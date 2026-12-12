import {bindBrowserNetwork} from './plugin-browser-proxy'
import {BrowserWindow, session} from 'electron'
import {randomUUID} from 'node:crypto'
import {ResponseCollector} from './plugin-capture'
import type {BrowserOptions, CaptureOptions} from '../shared/plugin-access'
import type {AccountService} from './accounts'
import {checkedTarget, cookieOriginAllowed, identityOrigins, isFudanHost} from './plugin-hosts'

export async function openBrowser(options: BrowserOptions, hosts: string[], parent: BrowserWindow, accounts: AccountService,
                                  signal: AbortSignal, check: () => void, onClose: () => void) {
    const auth: unknown = options.auth
    if (auth !== undefined && auth !== 'fudan-uis') throw new Error('身份源无效')
    if (!Array.isArray(options.allowedOrigins) || !options.allowedOrigins.length || options.allowedOrigins.length > 32) throw new Error('窗口域名无效')
    const origins = new Set(options.allowedOrigins.map(origin => {
        const url = checkedTarget(origin, hosts)
        if (url.origin !== origin || options.auth && !isFudanHost(url.hostname)) throw new Error('交互站点尚未获宿主批准')
        return origin
    }))
    const captureOrigins = new Set(origins)
    const initial = checkedTarget(options.url, hosts)
    if (!origins.has(initial.origin)) throw new Error('起始地址未获准')
    if (options.auth) identityOrigins.forEach(origin => origins.add(origin))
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
    isolated.webRequest.onBeforeRequest((details, reply) => {
        reply({cancel: !allowed(details.url)});
    })
    const win = new BrowserWindow({
        parent, show: false, title: String(options.title ?? '插件交互网页').slice(0, 80),
        webPreferences: {
            session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
            webviewTag: false, devTools: false, navigateOnDragDrop: false, disableDialogs: true
        }
    })
    const contents = win.webContents
    win.setMenu(null)
    const collector = new ResponseCollector(contents.debugger, captureOrigins, check)
    let stopNetwork: (() => void) | undefined
    let cleanup: Promise<void> | undefined

    function closeFromEvent() {
        void close().catch(error => {
            console.error('无法清理插件网页会话', error)
        })
    }

    function close() {
        if (!cleanup) {
            parent.removeListener('closed', closeFromEvent)
            signal.removeEventListener('abort', closeFromEvent)
            stopNetwork?.()
            cleanup = isolated.clearStorageData()
            if (!win.isDestroyed()) win.destroy()
            collector.close()
            onClose()
        }
        return cleanup
    }

    win.once('closed', closeFromEvent)
    parent.once('closed', closeFromEvent)
    signal.addEventListener('abort', closeFromEvent, {once: true})
    try {
        signal.throwIfAborted()
        stopNetwork = await bindBrowserNetwork(isolated, origins, check)
        if (cleanup) {
            stopNetwork();
            throw new Error('窗口已关闭')
        }
        contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
        await contents.loadURL('about:blank')
        for (const cookie of options.auth ? accounts.pluginBrowserCookies() : []) {
            check()
            if (!cookieOriginAllowed(cookie.url, cookie.domain, origins)) continue
            await isolated.cookies.set(cookie)
        }
        check()
        signal.throwIfAborted()
        contents.on('will-frame-navigate', event => {
            if (!allowed(event.url)) event.preventDefault()
        })
        contents.on('will-redirect', (event, url) => {
            if (!allowed(url)) event.preventDefault()
        })
        contents.setWindowOpenHandler(({url}) => {
            if (allowed(url)) void contents.loadURL(url).catch(() => undefined)
            return {action: 'deny'}
        })
        await collector.start(options.capture)
        check()
        void contents.loadURL(initial.href).catch(() => {
            if (!contents.isDestroyed() && !contents.getURL()) closeFromEvent()
        })
        win.show()
        return {close, capture: (options: CaptureOptions) => collector.capture(options)}
    } catch (error) {
        await close()
        throw error
    }
}
