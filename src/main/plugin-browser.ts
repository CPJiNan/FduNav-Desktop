import {allowsResource, browserPolicy, browserReadTarget} from './network/browser-policy'
import {bindBrowserNetwork} from './plugin-browser-proxy'
import {BrowserWindow, net, screen, session, type Session} from 'electron'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {Readable} from 'node:stream'
import {ResponseCollector} from './plugin-capture'
import type {
    BrowserOptions,
    CaptureOptions,
    ExternalRequest,
    SessionResponse as BrowserResponse
} from '../shared/plugin-access'
import type {AccountService} from './accounts'
import {cookieOriginAllowed} from './plugin-hosts'
import {limitedBody, withinDeadline} from './plugin-network'

function fitInteractionWindow(win: BrowserWindow) {
    if (win.isMaximized() || win.isFullScreen()) return
    const bounds = win.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    const width = Math.min(area.width, Math.max(bounds.width, 1180))
    const height = Math.min(area.height, Math.max(bounds.height, 760))
    win.setBounds({
        width, height,
        x: area.x + Math.floor((area.width - width) / 2),
        y: area.y + Math.floor((area.height - height) / 2)
    })
}

async function readPage(isolated: Session, target: URL, origins: ReadonlySet<string>, signal: AbortSignal) {
    signal.throwIfAborted()
    const request = net.request({
        url: target.href, session: isolated, credentials: 'include', redirect: 'manual', cache: 'no-store'
    })
    try {
        return await withinDeadline(new Promise<BrowserResponse>((resolve, reject) => {
            request.on('error', reject)
            request.once('redirect', (status, _method, url) => {
                try {
                    const location = browserReadTarget({url}, undefined, origins).href
                    resolve({status, ok: false, headers: {location}, body: ''})
                } catch {
                    reject(new Error('目标地址超出插件授权范围'))
                }
            })
            request.once('response', response => {
                if (!(response instanceof Readable)) {
                    reject(new Error('网页响应流不可用'))
                    return
                }
                const status = response.statusCode
                const type = String(response.headers['content-type'] ?? '').split(';')[0].toLowerCase()
                limitedBody(response).then(bytes => {
                    resolve({
                        status,
                        ok: status >= 200 && status < 300,
                        headers: {'content-type': type},
                        body: bytes.toString()
                    })
                }, reject)
            })
            request.end()
        }), signal)
    } finally {
        request.abort()
    }
}

export async function openBrowser(options: BrowserOptions, hosts: string[], parent: BrowserWindow, accounts: AccountService,
                                  signal: AbortSignal, check: () => void, onClose: () => void) {
    const {initial, origins, captureOrigins, targets, resources} = browserPolicy(options, hosts)
    const isolated = session.fromPartition('plugin-browser-' + randomUUID(), {cache: false})
    const allowed = (value: string) => {
        try {
            check()
            const url = new URL(value)
            return !url.username && !url.password && origins.has(url.origin)
        } catch {
            return false
        }
    }
    isolated.setPermissionRequestHandler((_contents, _permission, reply) => {
        reply(false);
    })
    isolated.setPermissionCheckHandler(() => false)
    isolated.on('will-download', event => {
        event.preventDefault();
    })
    let visible: { win: BrowserWindow; collector: ResponseCollector; page?: string } | undefined
    let stopNetwork: (() => void) | undefined
    let cleanup: Promise<void> | undefined
    let waiting: { target: string; resolve: () => void; reject: (error: Error) => void } | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    let navigating = false
    let capturing = !!options.capture

    isolated.webRequest.onBeforeRequest((details, reply) => {
        try {
            check()
            const page = visible?.win.webContents.getURL() ?? ''
            const asset = allowsResource(resources, page, details)
            reply({cancel: !asset && !allowed(details.url)})
        } catch {
            reply({cancel: true})
        }
    })

    function releaseWindow() {
        const view = visible
        if (!view) return
        visible = undefined
        view.win.removeListener('closed', closeFromEvent)
        view.collector.close()
        if (!view.win.isDestroyed()) view.win.destroy()
    }

    function closeFromEvent() {
        void close().catch(error => {
            console.error('无法清理插件网页会话', error)
        })
    }

    async function suspendWindow(win: BrowserWindow) {
        idle = setTimeout(closeFromEvent, 2 * 60 * 60_000)
        if (!capturing) {
            releaseWindow()
            return
        }
        win.hide()
        const contents = win.webContents
        if (contents.isLoading()) {
            const stopped = once(contents, 'did-stop-loading', {signal})
            contents.stop()
            await stopped
            check()
        }
        const committed = once(contents, 'did-navigate', {signal})
        await Promise.all([committed, contents.loadURL('about:blank')]).catch((error: unknown) => {
            throw new Error('无法载入空白页', {cause: error})
        })
        check()
        if (contents.getURL() !== 'about:blank') throw new Error('网页尚未完成切换')
        contents.navigationHistory.clear()
    }

    function close() {
        if (!cleanup) {
            clearTimeout(idle)
            waiting?.reject(new Error('窗口已关闭'))
            parent.removeListener('closed', closeFromEvent)
            signal.removeEventListener('abort', closeFromEvent)
            stopNetwork?.()
            cleanup = isolated.clearStorageData()
            releaseWindow()
            onClose()
        }
        return cleanup
    }

    async function createWindow() {
        check()
        const win = new BrowserWindow({
            parent, show: false, title: String(options.title ?? '插件交互网页').slice(0, 80),
            webPreferences: {
                session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
                webviewTag: false, devTools: false, navigateOnDragDrop: false, disableDialogs: true
            }
        })
        const contents = win.webContents
        const collector = new ResponseCollector(contents.debugger, captureOrigins, check)
        const view = {win, collector}
        visible = view
        win.once('closed', closeFromEvent)
        win.setMenu(null)
        contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
        contents.on('did-navigate', (_event, url, status) => {
            if (visible !== view) return
            visible.page = status >= 200 && status < 300 ? url.split(/[?#]/, 1)[0] : undefined
            if (waiting && visible.page === waiting.target) waiting.resolve()
        })
        contents.on('will-frame-navigate', event => {
            if (visible !== view || idle || !allowed(event.url)) event.preventDefault()
        })
        contents.on('will-redirect', (event, url) => {
            if (visible !== view || idle || !allowed(url)) event.preventDefault()
        })
        contents.setWindowOpenHandler(({url}) => {
            if (visible === view && !idle && allowed(url)) void contents.loadURL(url).catch(() => undefined)
            return {action: 'deny'}
        })
        await contents.loadURL('about:blank')
        check()
        await collector.start(options.capture)
        check()
        return win
    }

    async function waitForReturn(url: string) {
        check()
        const target = browserReadTarget({url}, options.auth, origins)
        if (target.href !== target.origin + target.pathname) throw new Error('返回地址不能含查询参数或片段')
        if (waiting || navigating || idle || !visible) throw new Error('窗口正在等待返回或已收起')
        const {win, page} = visible
        const contents = win.webContents
        const returned = page === target.href && contents.getURL().split(/[?#]/, 1)[0] === target.href
        if (!returned) fitInteractionWindow(win)
        const timer = setTimeout(() => {
            waiting?.reject(new Error('等待网页返回超时'))
            closeFromEvent()
        }, 240_000)
        try {
            await new Promise<void>((resolve, reject) => {
                waiting = {target: target.href, resolve, reject}
                if (returned) resolve()
            })
            check()
            await suspendWindow(win)
        } catch (error) {
            closeFromEvent()
            throw error
        } finally {
            clearTimeout(timer)
            waiting = undefined
        }
    }

    parent.once('closed', closeFromEvent)
    signal.addEventListener('abort', closeFromEvent, {once: true})
    try {
        signal.throwIfAborted()
        stopNetwork = await bindBrowserNetwork(isolated, targets, check)
        if (cleanup) {
            stopNetwork()
            throw new Error('窗口已关闭')
        }
        for (const cookie of options.auth ? accounts.pluginBrowserCookies() : []) {
            check()
            if (!cookieOriginAllowed(cookie.url, cookie.domain, origins)) continue
            await isolated.cookies.set(cookie)
        }
        const win = await createWindow()
        check()
        const contents = win.webContents
        void contents.loadURL(initial.href).catch(() => {
            if (visible?.win === win && !contents.isDestroyed() && !contents.getURL()) closeFromEvent()
        })
        win.show()
        return {
            close, waitForReturn,
            async capture(options: CaptureOptions) {
                check()
                if (!visible) throw new Error('窗口已收起')
                capturing = true
                return visible.collector.capture(options)
            },
            async navigate(url: string) {
                check()
                const target = browserReadTarget({url}, options.auth, origins)
                if (waiting || navigating) throw new Error('窗口正在等待返回或打开网页')
                navigating = true
                const wasIdle = !!idle
                clearTimeout(idle)
                idle = undefined
                const fresh = !visible
                let opened = false
                try {
                    const child = visible?.win ?? await createWindow()
                    check()
                    if (fresh) fitInteractionWindow(child)
                    if (child.isMinimized()) child.restore()
                    child.show()
                    opened = true
                    await child.webContents.loadURL(target.href).catch(() => {
                        throw new Error('无法在交互窗口打开网页')
                    })
                    check()
                    if (fresh) child.webContents.navigationHistory.clear()
                } catch (error) {
                    if (!opened) closeFromEvent()
                    else if (wasIdle && visible && !cleanup && !signal.aborted) {
                        await suspendWindow(visible.win).catch(closeFromEvent)
                    }
                    throw error
                } finally {
                    navigating = false
                }
            },
            async read(request: ExternalRequest, requestSignal: AbortSignal) {
                check()
                const target = browserReadTarget(request, options.auth, origins)
                idle?.refresh()
                const result = await readPage(isolated, target, origins, AbortSignal.any([signal, requestSignal]))
                check()
                return result
            }
        }
    } catch (error) {
        await close()
        throw error
    }
}
