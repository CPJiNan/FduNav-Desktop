import type {
    AccessPermission,
    BrowserOptions,
    CaptureOptions,
    ExternalRequest,
    MediaOpenOptions
} from '../shared/plugin-access'
import {validFileSaveRequest} from '../shared/plugin-access'
import {savePluginFile} from './plugin-file-save'
import {resolveService} from './plugin-services'
import {randomUUID} from 'node:crypto'
import {Readable} from 'node:stream'
import type {BrowserWindow} from 'electron'
import type {PluginManifest} from '../shared/plugins'
import {pluginOrigin} from '../shared/plugins'
import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {CampusAuthService} from './campus-auth'
import {forumImageExtension, isForumRead, parseResponseBody} from './plugin-resources'
import {checkedTarget, isFduholeHost, isFudanHost} from './plugin-hosts'
import {pickResponseHeaders, responseHeaderNames} from './plugin-headers'
import {openBrowser} from './plugin-browser'
import {limitedBody, network, timeout, withinDeadline} from './plugin-network'
import {createMediaGrant} from './plugin-media'

function requireAccess(manifest: PluginManifest, permission: AccessPermission) {
    if (!manifest.accessPermissions?.includes(permission)) throw new Error('插件缺少所需权限')
}

export function createPluginAccess(accounts: AccountService, forum: CampusAuthService,
                                   db: AppDatabase, current: (id: string) => PluginManifest) {
    const active = new Map<string, { controller: AbortController; check: () => void; parent: BrowserWindow }>()
    const saving = new Set<BrowserWindow>()
    const windows = new Map<string, Awaited<ReturnType<typeof openBrowser>>>()
    const invalidate = () => {
        for (const item of active.values()) {
            try {
                item.check()
            } catch {
                item.controller.abort()
            }
        }
    }
    accounts.sessionEvents.on('change', invalidate)
    return {
        cancelWindow(parent: BrowserWindow) {
            for (const item of active.values()) if (item.parent === parent) item.controller.abort()
        },
        invalidate, async invoke(id: string, action: string, input: unknown, parent: BrowserWindow) {
            const manifest = current(id)
            const hosts = manifest.hostPermissions ?? []
            const account = accounts.getState()
            const owner = JSON.stringify([account.username, account.status, account.lastLogin])
            const usesForum = action === 'auth.status' && input === 'campus-forum' ||
                action === 'net.fetch' && (input as ExternalRequest | null)?.auth === 'campus-forum'
            const forumSession = usesForum && account.username
                ? {username: account.username, version: forum.sessionVersion(account.username)} : null
            const controller = new AbortController()

            function check() {
                controller.signal.throwIfAborted()
                const state = accounts.getState()
                if (forumSession && forum.sessionVersion(forumSession.username) !== forumSession.version) throw new Error('校内社区账号状态已变化')
                if (parent.isDestroyed() || current(id) !== manifest || JSON.stringify([state.username, state.status, state.lastLogin]) !== owner) throw new Error('插件或账号授权已变更')
            }

            function reserve(key: string) {
                if (active.size >= 64 || active.has(key) || [...active.keys()].filter(value => value.startsWith(id + ':')).length >= 8) throw new Error('请求重复或超过并发上限')
                active.set(key, {controller, check, parent})
            }

            function browserWindow(sessionId: unknown) {
                requireAccess(manifest, 'browser')
                if (typeof sessionId !== 'string' || !sessionId) throw new Error('窗口标识无效')
                const key = id + ':browser:' + sessionId
                const win = active.get(key)?.parent === parent ? windows.get(key) : undefined
                if (!win) throw new Error('窗口不存在')
                return win
            }

            function cancelRequest(kind: 'save' | 'net') {
                if (typeof input !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(input)) throw new Error('请求标识无效')
                const request = active.get(id + ':' + kind + ':' + input)
                if (request?.parent === parent) request.controller.abort()
            }

            async function save() {
                if (!validFileSaveRequest(input)) throw new Error('保存参数无效，文件须非空且不超过 32 MiB。')
                if (saving.has(parent)) throw new Error('请先完成当前文件保存。')
                const key = id + ':save:' + input.requestId
                const cancel = () => {
                    controller.abort()
                }
                const checkSave = () => {
                    if (controller.signal.aborted) throw new Error('保存请求已取消或超时，请重新保存。')
                    check()
                    if (!parent.isVisible() || parent.webContents.isDestroyed()) throw new Error('保存窗口已不可用。')
                }
                checkSave()
                reserve(key)
                saving.add(parent)
                parent.once('closed', cancel)
                parent.once('hide', cancel)
                const contents = parent.webContents
                contents.once('render-process-gone', cancel)
                contents.once('did-navigate', cancel)
                const timer = setTimeout(cancel, 240_000)
                try {
                    return await savePluginFile(parent, id, input, checkSave)
                } finally {
                    clearTimeout(timer)
                    parent.removeListener('closed', cancel)
                    parent.removeListener('hide', cancel)
                    contents.removeListener('render-process-gone', cancel)
                    contents.removeListener('did-navigate', cancel)
                    saving.delete(parent)
                    active.delete(key)
                }
            }

            if (action === 'auth.status') {
                if (input !== 'fudan-uis' && input !== 'campus-forum') throw new Error('身份源无效')
                requireAccess(manifest, input)
                if (input === 'fudan-uis') return {
                    signedIn: account.status === 'signed-in',
                    status: account.status,
                    account: account.username
                }
                if (account.status !== 'signed-in' || !account.username) return {
                    signedIn: false,
                    status: 'missing',
                    account: null
                }
                const state = await forum.state(account.username)
                check()
                return {signedIn: state.loggedIn, status: state.status, account: state.email}
            }
            if (action === 'media.open') {
                requireAccess(manifest, 'net')
                const options = input as Partial<MediaOpenOptions> | null
                const target = options && typeof options.url === 'string' ? checkedTarget(options.url, hosts) : null
                if (!target) throw new Error('媒体地址无效')
                let auth: 'fudan-uis' | undefined
                if (options?.auth !== undefined) {
                    if (options.auth !== 'fudan-uis') throw new Error('媒体身份源无效')
                    requireAccess(manifest, 'fudan-uis')
                    if (!account.username || account.status !== 'signed-in') throw new Error('请先登录')
                    auth = 'fudan-uis'
                }
                const grant = createMediaGrant(id, target.href, auth)
                return {src: pluginOrigin(id) + '/__media/' + grant.token, expiresAt: grant.expires}
            }
            if (action === 'browser.waitForReturn' || action === 'browser.open' &&
                input && typeof input === 'object' && 'sessionId' in input) {
                requireAccess(manifest, 'browser-session')
                if (!input || typeof input !== 'object' || !('sessionId' in input) || typeof input.sessionId !== 'string' ||
                    !('url' in input) || typeof input.url !== 'string' || Object.keys(input).length !== 2) {
                    throw new Error('复用窗口只接受窗口标识和地址')
                }
                const win = browserWindow(input.sessionId)
                if (action === 'browser.waitForReturn') {
                    await win.waitForReturn(input.url)
                    check()
                    return
                }
                await win.navigate(input.url)
                check()
                return {sessionId: input.sessionId}
            }
            if (action === 'browser.open') {
                requireAccess(manifest, 'browser')
                const options = input as BrowserOptions
                if (options.capture) requireAccess(manifest, 'capture')
                if (options.auth) requireAccess(manifest, 'fudan-uis')
                const sessionId = randomUUID()
                const key = id + ':browser:' + sessionId
                reserve(key)
                const remove = () => {
                    active.delete(key);
                    windows.delete(key)
                    controller.abort()
                }
                try {
                    const win = await openBrowser(options, hosts, parent, accounts, controller.signal, check, remove)
                    if (!active.has(key)) throw new Error('窗口已关闭')
                    windows.set(key, win)
                    return {sessionId}
                } catch (error) {
                    remove();
                    throw error
                }
            }
            if (action === 'browser.capture' || action === 'browser.close') {
                const payload = input as { sessionId?: unknown; options?: CaptureOptions } | null
                const win = browserWindow(action === 'browser.close' ? input : payload?.sessionId)
                if (action === 'browser.close') return win.close()
                requireAccess(manifest, 'capture')
                if (!payload?.options) throw new Error('网页捕获参数无效')
                return win.capture(payload.options)
            }
            if (action === 'transfer.save' || action === 'transfer.cancelSave') {
                requireAccess(manifest, 'file-save')
                if (action === 'transfer.save') return save()
                cancelRequest('save')
                return
            }
            requireAccess(manifest, 'net')
            if (action === 'net.abort') {
                cancelRequest('net')
                return
            }
            const service = resolveService(action, input, manifest)
            if (service) {
                if (!account.username || account.status !== 'signed-in') throw new Error('请先登录')
                const key = id + ':net:' + service.requestId
                reserve(key)
                const cancel = () => {
                    controller.abort()
                }
                parent.once('closed', cancel)
                try {
                    return await service.run({
                        accounts, db, parent, username: account.username, check, signal: controller.signal
                    })
                } finally {
                    parent.removeListener('closed', cancel)
                    active.delete(key)
                }
            }
            if (action !== 'net.fetch') throw new Error('未知访问请求')
            const req = input as ExternalRequest
            const auth: unknown = req.auth
            if (auth !== undefined && auth !== 'fudan-uis' && auth !== 'campus-forum') throw new Error('身份源无效')
            const url = checkedTarget(req.url, hosts)
            const duration = timeout(req.timeoutMs)
            const requestId = req.requestId ?? randomUUID()
            if (typeof requestId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(requestId)) throw new Error('请求标识无效')
            const key = id + ':net:' + requestId
            reserve(key)
            const cancel = () => {
                controller.abort();
            }
            parent.once('closed', cancel)
            const timer = setTimeout(cancel, duration)
            const signal = controller.signal
            try {
                if (req.sessionId !== undefined) {
                    requireAccess(manifest, 'browser-session')
                    const result = await browserWindow(req.sessionId).read(req, signal)
                    check()
                    return result
                }
                if (req.auth === undefined) {
                    const result = await network(req, hosts, signal)
                    check()
                    return result
                }
                requireAccess(manifest, req.auth)
                if (!account.username || account.status !== 'signed-in') throw new Error('请先登录')
                if ((req.method ?? 'GET') !== 'GET' || req.body !== undefined) throw new Error('身份资源只支持已登录的只读查询')
                const names = responseHeaderNames(req.responseHeaders)
                if (req.auth === 'campus-forum') {
                    if (req.headers !== undefined) throw new Error('身份资源不支持自定义请求头')
                    if (['dataUrl', 'base64'].includes(req.responseType ?? '')) {
                        if (!isFduholeHost(url.hostname) || !forumImageExtension.test(url.pathname)) throw new Error('身份资源未获准')
                        const response = await withinDeadline(forum.getForum(account.username, url, duration, signal), signal)
                        check()
                        const type = (response.headers.get('content-type') ?? '').split(';')[0].toLowerCase()
                        const headers = pickResponseHeaders(Object.fromEntries(response.headers), names)
                        headers['content-type'] = type
                        if (!response.ok || !response.body) {
                            await response.body?.cancel()
                            return {
                                status: response.status,
                                ok: response.ok,
                                headers,
                                body: null
                            }
                        }
                        const bytes = await limitedBody(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]))
                        check()
                        if (!/^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(type)) throw new Error('仅支持静态图片类型')
                        const encoded = bytes.toString('base64')
                        return {
                            status: response.status, ok: true, headers,
                            body: req.responseType === 'base64' ? encoded : 'data:' + type + ';base64,' + encoded
                        }
                    }
                    if (req.responseType !== undefined && req.responseType !== 'json') throw new Error('身份资源仅支持 JSON')
                    if (!isForumRead(url)) throw new Error('身份资源未获准')
                    const response = await withinDeadline(forum.get(account.username, url.pathname.slice(4),
                        Object.fromEntries(url.searchParams), duration, signal), signal)
                    check()
                    const headers = pickResponseHeaders(Object.fromEntries(response.headers), names)
                    headers['content-type'] = 'application/json'
                    if (!response.ok || !response.body) {
                        await response.body?.cancel()
                        return {status: response.status, ok: response.ok, headers, body: null}
                    }
                    const bytes = await limitedBody(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]))
                    check()
                    return {
                        status: response.status,
                        ok: true,
                        headers,
                        body: parseResponseBody(bytes.toString())
                    }
                }
                if (req.headers !== undefined) throw new Error('身份资源不支持自定义请求头')
                if (!isFudanHost(url.hostname)) throw new Error('身份资源未获准')
                const read = () => network({
                    ...req,
                    responseType: req.responseType ?? 'text'
                }, hosts, signal, accounts.pluginCookie(url.href))
                let result = await read()
                if (result.status === 401) {
                    await withinDeadline(accounts.verify(), signal)
                    check()
                    result = await read()
                }
                check()
                return result
            } finally {
                clearTimeout(timer)
                controller.abort()
                parent.removeListener('closed', cancel)
                active.delete(key)
            }
        }
    }
}
