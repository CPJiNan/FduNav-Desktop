import {type BusinessContext, type RegisterBusinessHandler, reloadCliWindow} from './business-handlers'
import {app, type BrowserWindow, dialog, net, protocol, session, shell, type WebContents} from 'electron'
import {rm} from 'node:fs/promises'
import {extname, isAbsolute, join} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {Result} from '../shared/accounts'
import {
    githubProxies,
    type InstalledPlugin,
    normalizeGithubProxy,
    type OpenPluginManagerEvent,
    type PluginDownloadProgress,
    type PluginManagerTab,
    type PluginRoute,
    pluginScheme,
    pluginWebLink
} from '../shared/plugins'
import type {WidgetNavigateEvent} from '../shared/plugin-widgets'
import {isPluginId} from './plugin-manifest'
import {downloadPluginArchive, pluginDownloadAttempts} from './plugin-download'
import {githubUrl, PluginRegistry, testGithubProxy, validateGithubDownload} from './plugin-registry'
import type {PluginSecrets} from './plugin-secrets'
import {repositoryForArchive} from './plugin-readme'
import {PluginStorage} from './plugin-storage'
import {PluginStore} from './plugin-store'
import {
    cancelTask,
    closeAllTasks,
    closePluginTasks,
    finishTask,
    getTask,
    listTasks,
    progressTask,
    reconcilePluginTasks,
    startTask,
    takeTask
} from './plugin-tasks'

import type {AccountService} from './accounts'
import type {CampusAuthService} from './campus-auth'
import {createPluginAccess} from './plugin-access'
import {serveMedia} from './plugin-media'
import {PluginWidgetManager} from './plugin-widgets'
import {restrictPluginNavigation} from './plugin-navigation'
import {PluginLlmManager} from './plugin-llm'
import {asRecord} from './plugin-widget-authorization'
import {observeNativeHelperInput, PluginNativeHelpers} from './plugin-native-helper'
import {confirmNativeHelper} from './plugin-helper-consent'
import type {AppDatabase} from './database'
import type {LlmSettingsService} from './llm-settings'

function requirePlugin(store: PluginStore, input: unknown): InstalledPlugin {
    if (typeof input !== 'string' || !isPluginId(input)) throw new Error('插件标识无效。')
    const installed = store.snapshot(false).installed.find(item => item.manifest.id === input)
    if (!installed) throw new Error('插件未安装。')
    if (!installed.enabled) throw new Error('插件未启用。')
    return installed
}

function requireTaskPlugin(store: PluginStore, safeMode: boolean, input: unknown): InstalledPlugin {
    if (safeMode) throw new Error('安全模式已启用')
    const installed = requirePlugin(store, input)
    if (!installed.manifest.permissions.includes('tasks')) throw new Error('插件任务服务未启用。')
    return installed
}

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

function finalUrlAllowed(url: URL) {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return url.protocol === 'https:' || (url.protocol === 'http:' && local)
}

function pluginErrorMessage(error: unknown) {
    if (!(error instanceof Error)) return '插件操作失败。'
    if (/[\u3400-\u9fff]/.test(error.message)) return error.message
    if (/timeout|timed out|ERR_TIMED_OUT/i.test(error.message)) return '插件请求超时，请检查网络后重试。'
    if (/fetch|network|ERR_|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(error.message)) {
        return '无法连接网络，请检查网络或代理设置后重试。'
    }
    return '插件操作失败，请重试。'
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

export async function registerPluginHandlers(register: RegisterBusinessHandler, accounts: AccountService,
                                             forum: CampusAuthService, showWindow: (() => BrowserWindow | null) | undefined,
                                             options: {
                                                 db: AppDatabase;
                                                 llm: LlmSettingsService;
                                                 mainWindow: () => BrowserWindow | null;
                                                 prepareTray: () => void;
                                                 changed: () => void
                                             }) {
    const store = new PluginStore(join(app.getPath('userData'), 'plugins'))
    await store.load()
    let activeDownload: {
        controller: AbortController;
        sender?: WebContents;
        requestedId?: string;
        detached: boolean
    } | null = null
    const downloads = new WeakMap<WebContents, PluginDownloadProgress>()
    let downloadRevision = 0
    const pendingReadmes = new WeakMap<WebContents, Set<string>>()
    const pendingManagers = new WeakMap<WebContents, OpenPluginManagerEvent>()
    const pendingNavigations = new WeakMap<WebContents, WidgetNavigateEvent>()
    const rendererState = new WeakMap<WebContents, 'ready' | 'crashed'>()
    let registry = new PluginRegistry(store, {proxy: options.db.getGithubProxy()})
    const storage = new PluginStorage(join(app.getPath('userData'), 'plugins', 'storage'))
    let safeMode = app.commandLine.hasSwitch('safe-mode')
    let safeModeRevision = 0
    const accessRevoked = (revision: number) => safeMode || revision !== safeModeRevision
    let helpersBlocked = false
    const clearHelpers = async () => {
        const revision = safeModeRevision
        helpersBlocked = true
        try {
            await store.clearNativeHelpers()
            if (revision === safeModeRevision) helpersBlocked = false
        } catch {
            console.error('无法清除本机助手授权，本次运行已禁用助手唤醒。')
        }
    }
    if (safeMode) await clearHelpers()
    const generation = new PluginLlmManager(options.llm, id => {
        if (safeMode) throw new Error('安全模式已启用。')
        return requirePlugin(store, id).manifest
    })
    const renderer = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    const hostOrigin = renderer ? new URL(renderer).origin : 'file:'
    const csp = `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; ` +
        `img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; ` +
        `worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors ${hostOrigin}`

    protocol.handle(pluginScheme, async request => {
        if (safeMode) return new Response(null, {status: 403})
        const revision = safeModeRevision
        if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, {status: 405})
        try {
            const url = new URL(request.url)
            if (isPluginId(url.hostname) && !url.port && !url.username && !url.password && url.pathname.startsWith('/__media/')) {
                const plugin = store.snapshot(false).installed.find(item => item.manifest.id === url.hostname && item.enabled)
                if (!plugin) return new Response(null, {status: 404})
                return await serveMedia(request, url, accounts, plugin.manifest.hostPermissions ?? [])
            }
            const file = isPluginId(url.hostname) && !url.port && !url.username && !url.password
                ? await store.asset(url.hostname, decodeURIComponent(url.pathname.slice(1))) : null
            if (!file || accessRevoked(revision)) return new Response(null, {status: 404})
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
    rendererSession.setPermissionRequestHandler((_contents, _permission, reply, details) => {
        reply(!isPluginUrl(details.requestingUrl));
    })
    rendererSession.setPermissionCheckHandler((_contents, _permission, origin, details) =>
        ![origin, details.requestingUrl, details.securityOrigin].some(isPluginUrl))
    rendererSession.webRequest.onBeforeRequest({urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']}, (details, reply) => {
        reply({cancel: isPluginUrl(details.initiatorOrigin) || isPluginUrl(details.frame?.url)})
    })

    const access = createPluginAccess(accounts, forum, options.db, id => {
        if (safeMode) throw new Error('安全模式已启用')
        return requirePlugin(store, id).manifest
    })
    const navigateMain = (route: PluginRoute, pluginId: string) => {
        const target = showWindow?.() ?? options.mainWindow()
        if (!target || target.isDestroyed() || target.webContents.isDestroyed()) throw new Error('主窗口不可用。')
        const contents = target.webContents
        const payload: WidgetNavigateEvent = {route, pluginId}
        if (rendererState.get(contents) === 'ready') {
            contents.send('plugins:navigate-main', payload)
            return
        }
        pendingNavigations.set(contents, payload)
    }
    const widgets = new PluginWidgetManager(options.db, () => store.snapshot(safeMode), options.mainWindow,
        options.prepareTray, options.changed, (sender, window) => {
            generation.cancelSender(sender)
            access.cancelWindow(window)
            helpers.cancelWindow(window)
        }, navigateMain)
    const helpers = new PluginNativeHelpers({
        llm: options.llm,
        store, dialog, confirm: confirmNativeHelper, profile: app.getPath('userData'), packaged: app.isPackaged,
        surface: (window, id) => {
            if (safeMode || helpersBlocked || window.isDestroyed()) return false
            if (window === options.mainWindow()) return null
            const owner = widgets.owner(window.webContents)
            return owner?.pluginId === id && owner.preferences.visible && !owner.preferences.locked && owner.widget.entry
        }
    })
    const snapshot = () => {
        access.invalidate()
        return store.snapshot(safeMode)
    }
    const enterSafeMode = (window: BrowserWindow | null) => {
        safeMode = true
        safeModeRevision++
        helpers.stop()
        closeAllTasks('已进入插件安全模式。')
        generation.dispose()
        widgets.reconcile()
        access.invalidate()
        if (window && !window.isDestroyed()) {
            rendererState.delete(window.webContents)
            window.webContents.reload()
        }
        return clearHelpers()
    }
    const openManager = (window: BrowserWindow | null, input?: unknown, activate = false) => {
        let tab: PluginManagerTab = 'local'
        let reload = false
        let host = false
        if (input !== undefined && input !== null) {
            if (typeof input !== 'object' || Array.isArray(input)) throw new Error('插件管理参数无效。')
            const options = input as Record<string, unknown>
            if (options.tab !== undefined) {
                if (options.tab !== 'local' && options.tab !== 'market') throw new Error('插件管理标签页无效。')
                tab = options.tab
            }
            if (options.reload !== undefined) {
                if (typeof options.reload !== 'boolean') throw new Error('插件管理重载参数无效。')
                reload = options.reload
            }
            if (options.host !== undefined) {
                if (typeof options.host !== 'boolean') throw new Error('插件管理视图参数无效。')
                host = options.host
            }
        }
        const target = activate ? showWindow?.() ?? window : window
        if (!target || target.isDestroyed() || target.webContents.isDestroyed()) throw new Error('插件管理窗口不可用。')
        const contents = target.webContents
        const state = rendererState.get(contents)
        const payload: OpenPluginManagerEvent = {tab, host}
        if (state === 'ready' && !reload) {
            contents.send('plugins:open-manager', payload)
            return
        }
        pendingManagers.set(contents, payload)
        if (state !== undefined) {
            rendererState.delete(contents)
            contents.reload()
        }
    }
    const requirePath = (input: unknown) => {
        if (typeof input !== 'string' || !isAbsolute(input)) throw new Error('请提供插件包的绝对路径。')
        return input
    }

    function handle<T>(channel: string, action: (input: unknown, event: BusinessContext) => T | Promise<T>,
                       scope: 'renderer' | 'shared' = 'shared') {
        register(`plugins:${channel}`, async (event, input): Promise<Result<T>> => {
            try {
                return {ok: true, data: await action(input, event)}
            } catch (error) {
                return {ok: false, error: pluginErrorMessage(error)}
            }
        }, scope)
    }

    handle('access', (input, event) => {
        if (event.source !== 'renderer' || !event.window) throw new Error('插件调用来源无效')
        const {pluginId, action, input: payload} = input as { pluginId: string; action: string; input: unknown }
        return access.invoke(pluginId, action, payload, event.window)
    }, 'renderer')
    handle('widget-context', (_input, event) => widgets.context(event.sender), 'renderer')
    handle('native-helper', (input, event) => {
        const request = input as { pluginId?: unknown; action?: unknown } | null
        if (event.source !== 'renderer' || !event.window || !isPluginId(request?.pluginId) ||
            (request.action !== 'wake' && request.action !== 'status') || Object.keys(request).length !== 2) {
            throw new Error('助手请求无效。')
        }
        return helpers.invoke(event.window, request.pluginId, request.action)
    }, 'renderer')
    handle('helper-llm', (input, event) => {
        const request = asRecord(input)
        if (!event.window || !request || !isPluginId(request.pluginId)) throw new Error('本机模型请求无效。')
        return helpers.helperLlm(event.window, request.pluginId, request.action, request.target)
    }, 'renderer')
    handle('native-helper-list', (_, event) => {
        if (!event.window || event.window !== options.mainWindow()) throw new Error('仅主窗口可管理本机助手。')
        return store.snapshot(safeMode).installed.map(item => item.manifest.id).filter(id => store.nativeHelperOwner(id)?.nativeHelper)
    }, 'renderer')
    handle('native-helper-revoke', (id, event) => {
        if (!event.window || event.window !== options.mainWindow() || !isPluginId(id)) throw new Error('助手解绑请求无效。')
        return helpers.revoke(id)
    }, 'renderer')
    handle('widgets', (input, event) => {
        const value = input as { pluginId?: unknown; action?: unknown; input?: unknown } | null
        if (!value || typeof value.action !== 'string') throw new Error('桌面组件参数无效。')
        if (event.source === 'cli' && value.action === 'list' && value.pluginId === undefined) return widgets.list()
        if (!isPluginId(value.pluginId)) throw new Error('桌面组件参数无效。')
        if (event.source === 'renderer' && !event.sender) throw new Error('桌面组件参数无效。')
        return widgets.invoke(value.pluginId, value.action, value.input, event.source === 'renderer' ? event.sender : undefined)
    })
    handle('llm-generate', (input, event) => {
        const value = input as { pluginId?: unknown; action?: unknown; input?: unknown } | null
        if (!value || !isPluginId(value.pluginId) || typeof value.action !== 'string' || !event.sender) throw new Error('模型调用参数无效。')
        return generation.invoke(value.pluginId, value.action, value.input, event.sender)
    }, 'renderer')
    const changed = (event: BusinessContext) => {
        widgets.reconcile()
        reloadCliWindow(event)
        return snapshot()
    }

    const installed = (id: string, event: BusinessContext) => {
        helpers.stop(id)
        generation.cancelPlugin(id)
        widgets.closePlugin(id)
        closePluginTasks(id, '插件已重新安装。', true)
        const state = snapshot()
        if (event.window && !event.window.isDestroyed()) {
            const contents = event.window.webContents
            const ids = pendingReadmes.get(contents) ?? new Set<string>()
            ids.delete(id)
            if (state.installed.some(item => item.manifest.id === id && item.hasReadme)) ids.add(id)
            pendingReadmes.set(contents, ids)
        }
        reloadCliWindow(event)
        return state
    }

    async function remoteInstall(event: BusinessContext, source: PluginDownloadProgress['source'], requestedId: string | undefined,
                                 install: (signal: AbortSignal, report: (progress: PluginDownloadProgress) => void) => Promise<string>) {
        if (activeDownload) throw new Error('已有插件正在安装，请等待完成或先取消。')
        const enabled = new Set(store.snapshot(safeMode).installed.filter(item => item.enabled).map(item => item.manifest.id))
        const controller = new AbortController()
        const sender = event.sender
        activeDownload = {controller, sender, requestedId, detached: false}
        let pluginId = requestedId
        let progress: PluginDownloadProgress = {
            source, status: 'preparing', received: 0, total: null, attempt: 1, attempts: pluginDownloadAttempts
        }
        const report = (value: PluginDownloadProgress) => {
            if (!sender || sender.isDestroyed()) return
            progress = {...value, status: value.status ?? 'downloading', pluginId, revision: ++downloadRevision}
            downloads.set(sender, progress)
            try {
                sender.send('plugins:download-progress', progress)
            } catch {
            }
        }
        const finish = (status: 'completed' | 'cancelled' | 'failed') => {
            report({...progress, status, expiresAt: Date.now() + 10_000})
        }
        try {
            report(progress)
            pluginId = await install(controller.signal, report)
            const state = installed(pluginId, event)
            finish('completed')
            if (activeDownload.detached && sender && !sender.isDestroyed() && rendererState.get(sender) === 'ready' &&
                (enabled.has(pluginId) || state.installed.some(item => item.manifest.id === pluginId && item.enabled))) {
                sender.reload()
            }
            return sender ? {...state, download: progress} : state
        } catch (error) {
            finish(controller.signal.aborted ? 'cancelled' : 'failed')
            if (controller.signal.aborted) throw new Error('安装已取消。')
            throw error
        } finally {
            activeDownload = null
        }
    }

    handle('get', (startup, event) => {
        const contents = event.sender
        if (event.source !== 'renderer' || !contents) return snapshot()
        const download = downloads.get(contents)
        const current = download && (!download.expiresAt || download.expiresAt > Date.now()) ? {download} : {}
        if (startup !== true) return {...snapshot(), ...current}
        rendererState.set(contents, 'ready')
        const manager = pendingManagers.get(contents)
        pendingManagers.delete(contents)
        const navigation = pendingNavigations.get(contents)
        pendingNavigations.delete(contents)
        try {
            const state = snapshot()
            const ids = pendingReadmes.get(contents)
            pendingReadmes.delete(contents)
            return {
                ...state, ...current,
                ...(ids?.size ? {installedReadmes: [...ids]} : {}),
                ...(manager ? {openManager: manager} : {}),
                ...(navigation ? {navigateMain: navigation} : {})
            }
        } catch (error) {
            if (manager) contents.send('plugins:open-manager', manager)
            if (navigation) contents.send('plugins:navigate-main', navigation)
            throw error
        }
    })
    handle('has-readme', id => isPluginId(id) ? registry.hasReadme(id) : false)
    handle('readme', input => {
        const value = input as { id?: unknown } | null
        if (!isPluginId(value?.id)) throw new Error('插件 ID 无效。')
        return registry.readme(value.id)
    })
    handle('open-link', async input => {
        const url = typeof input === 'string' && pluginWebLink(input)
        if (!url) throw new Error('插件链接无效。')
        await shell.openExternal(url)
    })
    handle('reload', async (_input, event) => {
        try {
            await store.reload()
            helpers.reconcile()
            generation.dispose()
            widgets.reloadPages()
            reconcilePluginTasks(new Map(snapshot().installed.map(item => [item.manifest.id, item.enabled])))
        } catch (error) {
            access.invalidate()
            helpers.stop()
            generation.dispose()
            widgets.suspend()
            closeAllTasks('无法重新加载插件。')
            throw error
        } finally {
            reloadCliWindow(event)
        }
        return snapshot()
    })
    handle('market', input => registry.list(input === true))
    handle('stars', input => typeof input === 'string' ? registry.stars(input) : null)
    handle('get-github-proxy', () => registry.proxy, 'renderer')
    handle('test-github-proxy', input => {
        const proxy = normalizeGithubProxy(input)
        if (!proxy) throw new Error('GitHub 代理地址无效。')
        return testGithubProxy(proxy)
    }, 'renderer')
    handle('set-github-proxy', input => {
        const proxy = normalizeGithubProxy(input)
        if (!proxy) throw new Error('GitHub 代理地址无效。')
        if (proxy === registry.proxy) return
        if (activeDownload) throw new Error('请等待插件下载完成后再切换代理。')
        options.db.setGithubProxy(proxy)
        registry = new PluginRegistry(store, {proxy})
    }, 'renderer')
    handle('check-updates', force => registry.checkUpdates(force === true), 'renderer')
    handle('update', (input, event) => {
        if (!input || typeof input !== 'object' || !('id' in input) || !('version' in input)) throw new Error('更新参数无效。')
        const {id, version} = input
        if (!isPluginId(id) || typeof version !== 'string' || !version || version.length > 80) throw new Error('更新参数无效。')
        return remoteInstall(event, 'market', id, (signal, report) => registry.update(id, version, signal, report))
    }, 'renderer')
    handle('install-market', async (input, event) => {
        const value = input && typeof input === 'object' && !Array.isArray(input)
            ? input as Record<string, unknown> : null
        if (!value || !isPluginId(value.id)) throw new Error('插件 ID 无效。')
        const id = value.id
        return remoteInstall(event, 'market', id, (signal, report) => registry.install(id, signal, report))
    })
    handle('install-directory', async (input, event) => {
        if (event.source === 'cli') {
            return installed(await store.installDirectory(requirePath(input)), event)
        }
        const window = event.window
        if (!window) throw new Error('无法打开插件目录选择器。')
        const result = await dialog.showOpenDialog(window, {title: '选择插件包目录', properties: ['openDirectory']})
        if (result.canceled || !result.filePaths[0]) return null
        return installed(await store.installDirectory(result.filePaths[0]), event)
    })
    handle('install-archive', async (input, event) => {
        if (event.source === 'cli') {
            return installed(await store.installArchive(requirePath(input)), event)
        }
        const window = event.window
        if (!window) throw new Error('无法打开插件压缩包选择器。')
        const result = await dialog.showOpenDialog(window, {
            title: '选择插件压缩包',
            properties: ['openFile'],
            filters: [{name: '插件压缩包', extensions: ['zip']}]
        })
        if (result.canceled || !result.filePaths[0]) return null
        return installed(await store.installArchive(result.filePaths[0]), event)
    })
    handle('install-url', async (input, event) => {
        if (typeof input !== 'string') throw new Error('插件地址无效。')
        const url = pluginUrl(input)
        const repo = repositoryForArchive(url)
        const downloadUrl = repo && !url.search && !url.hash ? githubUrl(url.href, registry.proxy) : url.href
        return remoteInstall(event, 'url', undefined, async (signal, onProgress) => {
            const downloaded = await downloadPluginArchive({
                url: downloadUrl,
                source: 'url',
                omitCredentials: downloadUrl !== url.href || githubProxies.includes(url.origin),
                signal,
                onProgress,
                validateFinalUrl: final => {
                    if (downloadUrl !== url.href) validateGithubDownload(final, downloadUrl, registry.proxy)
                    else if (!finalUrlAllowed(final)) throw new Error('插件地址必须使用 HTTPS。')
                }
            })
            try {
                const readme = repo ? await registry.installReadme(repo, signal) : undefined
                return await store.installArchive(downloaded.file, undefined, signal, readme, `网址安装 · ${repo ?? url.origin}`)
            } finally {
                await rm(downloaded.directory, {recursive: true, force: true}).catch(() => undefined)
            }
        })
    })
    const storageRequest = (input: unknown): Record<string, unknown> & { id: string } => {
        const value = input && typeof input === 'object' && !Array.isArray(input)
            ? input as Record<string, unknown> : null
        if (!value || !isPluginId(value.id)) throw new Error('插件存储参数无效。')
        return value as Record<string, unknown> & { id: string }
    }
    handle('storage-get', async input => {
        const value = storageRequest(input)
        if (typeof value.key !== 'string') throw new Error('插件存储参数无效。')
        return storage.get(value.id, value.key)
    })
    handle('storage-set', async input => {
        const value = storageRequest(input)
        if (typeof value.key !== 'string') throw new Error('插件存储参数无效。')
        await storage.set(value.id, value.key, value.value)
    })
    handle('storage-delete', async input => {
        const value = storageRequest(input)
        if (typeof value.key !== 'string') throw new Error('插件存储参数无效。')
        await storage.delete(value.id, value.key)
    })
    handle('storage-clear', async input => {
        await storage.clear(storageRequest(input).id)
    })
    handle('storage-keys', input => storage.keys(storageRequest(input).id))

    function secret<T>(channel: string, action: (vault: PluginSecrets, id: string, value: Record<string, unknown>) => Promise<T>) {
        handle(channel, async (input, event) => {
            if (event.source !== 'renderer' || !event.window || safeMode) throw new Error('插件密钥服务不可用。')
            const revision = safeModeRevision
            const value = storageRequest(typeof input === 'string' ? {id: input} : input)
            return store.withSecrets(value.id, async vault => {
                if (accessRevoked(revision)) throw new Error('插件密钥服务不可用。')
                const result = await action(vault, value.id, value)
                if (accessRevoked(revision)) throw new Error('插件密钥服务不可用。')
                return result
            })
        }, 'renderer')
    }

    secret('secret-get', (vault, id, value) => vault.get(id, value.key))
    secret('secret-set', (vault, id, value) => vault.set(id, value.key, value.value))
    secret('secret-delete', (vault, id, value) => vault.delete(id, value.key))
    secret('secret-clear', (vault, id) => vault.clear(id))
    secret('secret-keys', (vault, id) => vault.keys(id))
    handle('cancel-install', () => {
        activeDownload?.controller.abort()
        return null
    })
    handle('set-enabled', async (input, event) => {
        const value = input as { id?: unknown; enabled?: unknown } | null
        if (!isPluginId(value?.id) || typeof value.enabled !== 'boolean') throw new Error('插件状态无效。')
        await store.setEnabled(value.id, value.enabled)
        if (!value.enabled) {
            helpers.stop(value.id)
            closePluginTasks(value.id, '插件已禁用。')
            generation.cancelPlugin(value.id)
            widgets.closePlugin(value.id)
        }
        return changed(event)
    })
    handle('select-application', async (id, event) => {
        if (id !== null && !isPluginId(id)) throw new Error('插件 ID 无效。')
        await store.selectApplication(id)
        return changed(event)
    })
    handle('remove', async (key, event) => {
        if (activeDownload) {
            const target = isPluginId(key) ? key : snapshot().failures?.find(item => item.key === key)?.id
            if (!activeDownload.requestedId || activeDownload.requestedId === target) {
                throw new Error('请等待插件安装完成或先取消下载，再卸载。')
            }
        }
        let id: string | undefined
        try {
            if (isPluginId(key)) {
                id = key
                await store.remove(id)
            } else if (typeof key === 'string' && key.startsWith('failed:')) {
                id = await store.removeFailed(key)
            } else throw new Error('插件 ID 无效。')
        } finally {
            helpers.reconcile()
        }
        if (!id) return changed(event)
        generation.cancelPlugin(id)
        widgets.closePlugin(id, true)
        closePluginTasks(id, '插件已卸载。', true)
        return changed(event)
    })
    handle('open-manager', (input, event) => {
        openManager(event.window, input, event.source === 'cli')
    })
    handle('enter-safe-mode', (_input, event) => enterSafeMode(event.window))
    handle('exit-safe-mode', (_input, event) => {
        safeMode = false
        void widgets.restore().catch(error => {
            console.error('无法恢复桌面组件', error)
        })
        if (event.source === 'cli') return changed(event)
    })

    handle('tasks.start', input => {
        const {pluginId, type, input: payload} = (input ?? {}) as { pluginId?: string; type?: string; input?: unknown }
        const installed = requireTaskPlugin(store, safeMode, pluginId)
        if (typeof type !== 'string' || !installed.manifest.operations?.tasks?.includes(type)) {
            throw new Error(`插件未声明任务类型：${type}`)
        }
        return startTask(installed.manifest.id, type, payload)
    })
    handle('tasks.list', input => {
        requireTaskPlugin(store, safeMode, input)
        return listTasks(input as string)
    })
    handle('tasks.get', input => {
        const {pluginId, taskId} = (input ?? {}) as { pluginId?: string; taskId?: string }
        requireTaskPlugin(store, safeMode, pluginId)
        if (typeof taskId !== 'string' || !taskId) throw new Error('任务编号无效。')
        return getTask(pluginId as string, taskId)
    })
    handle('tasks.cancel', input => {
        const {pluginId, taskId} = (input ?? {}) as { pluginId?: string; taskId?: string }
        requireTaskPlugin(store, safeMode, pluginId)
        if (typeof taskId !== 'string' || !taskId) throw new Error('任务编号无效。')
        return cancelTask(pluginId as string, taskId)
    })
    handle('tasks.take', input => {
        requireTaskPlugin(store, safeMode, input)
        return takeTask(input as string)
    })
    handle('tasks.progress', input => {
        const {pluginId, taskId, progress} = (input ?? {}) as {
            pluginId?: string; taskId?: string; progress?: { step: number; total: number }
        }
        requireTaskPlugin(store, safeMode, pluginId)
        if (typeof taskId !== 'string' || !progress) throw new Error('进度参数无效。')
        progressTask(pluginId as string, taskId, progress)
    })
    handle('tasks.finish', input => {
        const {pluginId, taskId, result, error} = (input ?? {}) as {
            pluginId?: string; taskId?: string; result?: unknown; error?: string
        }
        requireTaskPlugin(store, safeMode, pluginId)
        if (typeof taskId !== 'string') throw new Error('任务编号无效。')
        finishTask(pluginId as string, taskId, {result, error})
    })

    return {
        widgets,
        navigateMain,
        dailySources() {
            const state = store.snapshot(safeMode)
            return new Map(state.safeMode ? [] : state.installed.filter(item => item.enabled)
                .map(item => [item.manifest.id, item.manifest.name] as const))
        },
        readDailyReport(id: string, user: string) {
            return storage.get(id, 'daily-report:' + user)
        },
        pageIds(): string[] {
            return store.snapshot(safeMode).installed
                .filter(item => item.enabled)
                .flatMap(item => (item.manifest.pages ?? []).map(page => `plugin.${item.manifest.id}/${page.id}`))
        },
        dispose() {
            helpersBlocked = true
            helpers.stop()
            generation.dispose()
            widgets.dispose()
        },
        enterSafeMode,
        openManager,
        attach(window: BrowserWindow) {
            const contents = window.webContents
            observeNativeHelperInput(contents)
            const workerLost = () => {
                if (activeDownload?.sender === contents) activeDownload.detached = true
                helpers.cancelWindow(window)
                access.cancelWindow(window)
                generation.cancelSender(contents)
                closeAllTasks('插件工作页已关闭。', true)
            }
            contents.on('render-process-gone', () => {
                rendererState.set(contents, 'crashed')
                workerLost()
            })
            contents.on('destroyed', workerLost)
            contents.on('did-start-navigation', navigation => {
                if (navigation.isMainFrame && !navigation.isSameDocument) {
                    rendererState.delete(contents)
                    workerLost()
                }
            })
            restrictPluginNavigation(contents)
            contents.on('before-input-event', (event, input) => {
                if (input.type === 'keyDown' && !input.isAutoRepeat && (input.control || input.meta) && input.shift &&
                    !input.alt && input.key.toLowerCase() === 'p') {
                    event.preventDefault()
                    void enterSafeMode(window)
                }
            })
        }
    }
}
