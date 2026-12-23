import {type BrowserWindow, MessageChannelMain} from 'electron'
import type {NativeHelperDetails} from '../shared/plugin-native-helper'

export function confirmNativeHelper(window: BrowserWindow, details: NativeHelperDetails, signal: AbortSignal) {
    if (signal.aborted || window.isDestroyed() || !window.isVisible()) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
        const {port1, port2} = new MessageChannelMain()
        let settled = false
        let ready = false
        const cancel = () => { finish(false) }
        const timer = setTimeout(cancel, 5000)
        function finish(allowed: boolean) {
            if (settled) return
            settled = true
            clearTimeout(timer)
            signal.removeEventListener('abort', cancel)
            window.removeListener('hide', cancel)
            window.removeListener('closed', cancel)
            port1.close()
            resolve(allowed)
        }
        signal.addEventListener('abort', cancel, {once: true})
        window.once('hide', cancel)
        window.once('closed', cancel)
        port1.once('close', cancel)
        port1.on('message', ({data}) => {
            if (!ready && data === 'ready') {
                ready = true
                clearTimeout(timer)
                return
            }
            finish(ready && data === true && !window.isDestroyed() && window.isVisible() && window.isFocused())
        })
        port1.start()
        try {
            window.webContents.postMessage('plugins:helper-consent', details, [port2])
        } catch {
            port2.close()
            cancel()
        }
    })
}
