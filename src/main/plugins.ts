import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import {app, type BrowserWindow, dialog, net, protocol, session} from 'electron'
import {mkdtemp, open, rm} from 'node:fs/promises'
import {dirname, extname, isAbsolute, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {Result} from '../shared/accounts'
import {type InstalledPlugin, pluginScheme} from '../shared/plugins'
import {isPluginId} from './plugin-manifest'
import {PluginRegistry} from './plugin-registry'
import {PluginStore} from './plugin-store'
import {cancelTask, closeAllTasks, finishTask, getTask, listTasks, progressTask, startTask, takeTask} from './plugin-tasks'

const archiveByteLimit = 256 * 1024 * 1024

function requirePlugin(store: PluginStore, input: unknown): InstalledPlugin {
    if (typeof input !== 'string' || !isPluginId(input)) throw new Error('插件标识无效。')
    const installed = store.snapshot(false).installed.find(item => item.manifest.id === input)
    if (!installed) throw new Error('插件未安装。')
    if (!installed.enabled) throw new Error('插件未启用。')
    return installed
}
let activeDownload: AbortController | null = null

function pluginUrl(input: string) {
    if (input.length > 2048) throw new Error('插件地址过长。')
    let url: URL
    try {
        url = new URL(input.trim())
    } catch {
        throw new Error('插件地址无效。')
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('插件地址必须使用 HTTPS。')
    if (url.username || url.password) throw new Error('插件地址不能包含账号密码。')
    return url
}

async function fetchArchive(url: URL, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(120_000)
    const response = await net.fetch(url.href, {
        redirect: 'follow',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (!response.ok) throw new Error(`下载插件失败（HTTP ${response.status}）。`)
    const final = response.url ? new URL(response.url) : url
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(final.hostname)
    if (final.protocol !== 'https:' && !(final.protocol === 'http:' && local)) {
        throw new Error('插件地址必须使用 HTTPS。')
    }
    const length = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(length) && length > archiveByteLimit) throw new Error('插件压缩包不能超过 256 MiB。')
    if (!response.body) throw new Error('下载插件失败。')
    const directory = await mkdtemp(join(app.getPath('temp'), 'fdunav-plugin-'))
    const file = join(directory, 'plugin.zip')
    try {
        const handle = await open(file, 'w')
        try {
            const reader = response.body.getReader()
            let total = 0
            for (; ;) {
                const {done, value} = await reader.read()
                if (done) break
                total += value.byteLength
                if (total > archiveByteLimit) throw new Error('插件压缩包不能超过 256 MiB。')
                await handle.write(value)
            }
        } finally {
            await handle.close()
        }
        return file
    } catch (error) {
        await rm(directory, {recursive: true, force: true}).catch(() => undefined)
        throw error
    }
}

const contentTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml'
}

const isPluginUrl = (url?: string) => url?.startsWith(`${pluginScheme}://`) === true

export function registerPluginScheme() {
    protocol.registerSchemesAsPrivileged([{
        scheme: pluginScheme,
        privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true}
    }])
}

export async function registerPluginHandlers(register: RegisterBusinessHandler) {
    const store = new PluginStore(join(app.getPath('userData'), 'plugins'))
    await store.load()
    const registry = new PluginRegistry(store)
    let safeMode = app.commandLine.hasSwitch('safe-mode')
    const renderer = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    const hostOrigin = renderer ? new URL(renderer).origin : 'file:'
    const csp = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; ` +
        `img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; ` +
        `worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors ${hostOrigin}`

    protocol.handle(pluginScheme, async request => {
        if (safeMode) return new Response(null, {status: 403})
        if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status: 405})
        try {
            const url = new URL(request.url)
            const file = isPluginId(url.hostname) && !url.port && !url.username && !url.password
                ? await store.asset(url.hostname, decodeURIComponent(url.pathname.slice(1))) : null
            if (!file || safeMode) return new Response(null, {status: 404})
            const range = request.headers.get('range')
            const resource = await net.fetch(pathToFileURL(file).href, {
                method: request.method, headers: range ? {Range: range} : undefined
            })
            const headers = new Headers(resource.headers)
            const type = contentTypes[extname(file).toLowerCase()]
            if (type) headers.set('Content-Type', type)
            headers.set('Content-Security-Policy', csp)
            headers.set('Cache-Control', 'no-store')
            headers.set('X-Content-Type-Options', 'nosniff')
            return new Response(request.method === 'HEAD' ? null : resource.body, {status: resource.status, headers})
        } catch {
            return new Response(null, {status: 404})
        }
    })

    const rendererSession = session.defaultSession
    rendererSession.setPermissionRequestHandler((_contents, _permission, reply, details) => reply(!isPluginUrl(details.requestingUrl)))
    rendererSession.setPermissionCheckHandler((_contents, _permission, origin, details) =>
        ![origin, details.requestingUrl, details.securityOrigin].some(isPluginUrl))
    rendererSession.webRequest.onBeforeRequest({urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']}, (details, reply) => {
        reply({cancel: isPluginUrl(details.initiatorOrigin) || isPluginUrl(details.frame?.url)})
    })

    const snapshot = () => store.snapshot(safeMode)
    const enterSafeMode = (window: BrowserWindow | null) => {
        safeMode = true
        if (window && !window.isDestroyed()) window.webContents.reload()
    }
    const requirePath = (input: unknown) => {
        if (typeof input !== 'string' || !isAbsolute(input)) throw new Error('请提供插件包的绝对路径。')
        return input
    }

    function handle<T>(channel: string, action: (input: unknown, event: BusinessContext) => T | Promise<T>) {
        register(`plugins:${channel}`, async (event, input): Promise<Result<T>> => {
            try {
                return {ok: true, data: await action(input, event)}
            } catch (error) {
                return {ok: false, error: error instanceof Error ? error.message : '插件操作失败。'}
            }
        })
    }

    handle('get', snapshot)
    handle('reload', async () => {
        await store.reload()
        return snapshot()
    })
    handle('market', input => registry.list(input === true))
    handle('install-market', async input => {
        const value = input && typeof input === 'object' && !Array.isArray(input)
            ? input as Record<string, unknown> : null
        if (!value || !isPluginId(value.id)) throw new Error('插件 ID 无效。')
        await registry.install(value.id)
        return snapshot()
    })
    handle('install-directory', async (input, event) => {
        if (event.source === 'cli') {
            await store.installDirectory(requirePath(input))
            return snapshot()
        }
        const window = event.window
        if (!window) throw new Error('无法打开插件目录选择器。')
        const result = await dialog.showOpenDialog(window, {title: '选择插件包目录', properties: ['openDirectory']})
        if (result.canceled || !result.filePaths[0]) return null
        await store.installDirectory(result.filePaths[0])
        return snapshot()
    })
    handle('install-archive', async (input, event) => {
        if (event.source === 'cli') {
            await store.installArchive(requirePath(input))
            return snapshot()
        }
        const window = event.window
        if (!window) throw new Error('无法打开插件压缩包选择器。')
        const result = await dialog.showOpenDialog(window, {
            title: '选择插件压缩包',
            properties: ['openFile'],
            filters: [{name: '插件压缩包', extensions: ['zip']}]
        })
        if (result.canceled || !result.filePaths[0]) return null
        await store.installArchive(result.filePaths[0])
        return snapshot()
    })
    handle('install-url', async input => {
        if (typeof input !== 'string') throw new Error('插件地址无效。')
        const controller = new AbortController()
        activeDownload = controller
        let file: string
        try {
            file = await fetchArchive(pluginUrl(input), controller.signal)
        } catch (error) {
            if (controller.signal.aborted) throw new Error('安装已取消。')
            throw error
        } finally {
            if (activeDownload === controller) activeDownload = null
        }
        try {
            await store.installArchive(file)
        } finally {
            await rm(dirname(file), {recursive: true, force: true}).catch(() => undefined)
        }
        return snapshot()
    })
    const changed = (event: BusinessContext) => {
        if (event.source === 'cli' && event.window && !event.window.isDestroyed()) event.window.webContents.reload()
        return snapshot()
    }
    handle('cancel-install', () => {
        activeDownload?.abort()
        registry.cancel()
        return null
    })
    handle('set-enabled', async (input, event) => {
        const value = input as { id?: unknown; enabled?: unknown } | null
        if (!isPluginId(value?.id) || typeof value.enabled !== 'boolean') throw new Error('插件状态无效。')
        await store.setEnabled(value.id, value.enabled)
        return changed(event)
    })
    handle('select-application', async (id, event) => {
        if (id !== null && !isPluginId(id)) throw new Error('插件 ID 无效。')
        await store.selectApplication(id)
        return changed(event)
    })
    handle('remove', async (id, event) => {
        if (!isPluginId(id)) throw new Error('插件 ID 无效。')
        await store.remove(id)
        return changed(event)
    })
    handle('enter-safe-mode', (_input, event) => enterSafeMode(event.window))
    handle('exit-safe-mode', (_input, event) => {
        safeMode = false
        if (event.source === 'cli') return changed(event)
    })

    handle('tasks.start', input => {
        const {pluginId, type, input: payload} = (input ?? {}) as {pluginId?: string; type?: string; input?: unknown}
        const installed = requirePlugin(store, pluginId)
        const taskType = String(type)
        if (!installed.manifest.operations?.tasks?.includes(taskType)) {
            throw new Error(`插件未声明任务类型：${taskType}`)
        }
        return startTask(pluginId as string, taskType, payload)
    })
    handle('tasks.list', input => {
        requirePlugin(store, input)
        return listTasks(input as string)
    })
    handle('tasks.get', input => {
        const {pluginId, taskId} = (input ?? {}) as {pluginId?: string; taskId?: string}
        requirePlugin(store, pluginId)
        return getTask(pluginId as string, String(taskId))
    })
    handle('tasks.cancel', input => {
        const {pluginId, taskId} = (input ?? {}) as {pluginId?: string; taskId?: string}
        requirePlugin(store, pluginId)
        return cancelTask(pluginId as string, String(taskId))
    })
    handle('tasks.take', input => {
        requirePlugin(store, input)
        return takeTask(input as string)
    })
    handle('tasks.progress', input => {
        const {pluginId, taskId, progress} = (input ?? {}) as {
            pluginId?: string; taskId?: string; progress?: {step: number; total: number}
        }
        requirePlugin(store, pluginId)
        if (typeof taskId !== 'string' || !progress) throw new Error('进度参数无效。')
        progressTask(pluginId as string, taskId, progress)
    })
    handle('tasks.finish', input => {
        const {pluginId, taskId, result, error} = (input ?? {}) as {
            pluginId?: string; taskId?: string; result?: unknown; error?: string
        }
        requirePlugin(store, pluginId)
        if (typeof taskId !== 'string') throw new Error('任务编号无效。')
        finishTask(pluginId as string, taskId, {result, error})
    })

    return {
        enterSafeMode,
        attach(window: BrowserWindow) {
            window.webContents.on('will-frame-navigate', event => {
                const previous = [event.frame?.url, event.initiator?.url].find(isPluginUrl)
                if (!previous) return
                const from = new URL(previous)
                const allowed = !event.isMainFrame && isPluginUrl(event.url) && new URL(event.url).host === from.host
                if (!allowed) event.preventDefault()
            })
            window.webContents.on('before-input-event', (event, input) => {
                if (input.type === 'keyDown' && !input.isAutoRepeat && (input.control || input.meta) && input.shift &&
                    !input.alt && input.key.toLowerCase() === 'p') {
                    event.preventDefault()
                    enterSafeMode(window)
                }
            })
        }
    }
}
