import {allowsResource, browserPolicy} from './network/browser-policy'
import {bindBrowserNetwork} from './plugin-browser-proxy'
import {BrowserWindow, session} from 'electron'
import {randomUUID} from 'node:crypto'
import {ResponseCollector} from './plugin-capture'
import type {BrowserOptions, CaptureOptions} from '../shared/plugin-access'
import type {AccountService} from './accounts'
import {cookieOriginAllowed} from './plugin-hosts'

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
    const win = new BrowserWindow({
        parent, show: false, title: String(options.title ?? '插件交互网页').slice(0, 80),
        webPreferences: {
            session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false,
            webviewTag: false, devTools: false, navigateOnDragDrop: false, disableDialogs: true
        }
    })
    const contents = win.webContents
    isolated.webRequest.onBeforeRequest((details, reply) => {
        try {
            check()
            const asset = allowsResource(resources, contents.getURL(), details)
            reply({cancel: !asset && !allowed(details.url)})
        } catch {
            reply({cancel: true})
        }
    })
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
        stopNetwork = await bindBrowserNetwork(isolated, targets, check)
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
