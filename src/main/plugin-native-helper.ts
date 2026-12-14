import type {BrowserWindow, dialog, WebContents, WebFrameMain} from 'electron'
import type {ChildProcess} from 'node:child_process'
import type {NativeHelperResult} from '../shared/plugin-native-helper'
import {pluginOrigin} from '../shared/plugins.ts'
import {readNativeHelper, startNativeHelper} from './native-helper-process.ts'
import type {PluginStore} from './plugin-store'

// Record the actual focused subframe on mouse release, after the press moved
// focus. A DOM click or a message sent from another frame cannot mint a token.
const gestures = new WeakMap<WebContents, {frame: WebFrameMain; time: number}>()

export function observeNativeHelperInput(contents: WebContents) {
    const clear = () => gestures.delete(contents)
    const record = () => {
        clear()
        const frame = contents.focusedFrame
        if (frame?.parent === contents.mainFrame) gestures.set(contents, {frame, time: performance.now()})
    }
    contents.on('blur', clear)
    contents.on('did-start-navigation', clear)
    contents.on('before-mouse-event', (_, mouse) => {
        if (mouse.type === 'mouseDown') clear()
        if (mouse.type === 'mouseUp' && mouse.button === 'left') record()
    })
    contents.on('before-input-event', (_, input) => {
        if (input.type === 'keyDown') clear()
        if (input.isAutoRepeat || input.isComposing || input.alt || input.control || input.meta || input.shift) return
        if ((input.type === 'keyDown' && input.key === 'Enter') ||
            (input.type === 'keyUp' && input.code === 'Space')) record()
    })
}

interface Options {
    store: Pick<PluginStore, 'nativeHelperOwner' | 'setNativeHelper'>
    dialog: Pick<typeof dialog, 'showOpenDialog' | 'showMessageBox'>
    profile: string
    packaged: boolean
    // null for the main window, the declared entry for a widget, false to deny.
    surface: (window: BrowserWindow, id: string) => string | null | false
}

const denied: NativeHelperResult = {ok: false, code: 'denied', error: '请在已启用的插件界面中点击唤醒。'}
const failed: NativeHelperResult = {ok: false, code: 'failed', error: '本机助手未能启动，请检查助手文件和运行环境。'}

export class PluginNativeHelpers {
    private readonly options: Options
    private pending?: {id: string; window: BrowserWindow}
    private readonly children = new Map<string, {directory: string; sha256: string; child: ChildProcess}>()

    constructor(options: Options) {
        this.options = options
    }

    cancelWindow(window: BrowserWindow) {
        if (this.pending?.window === window) this.pending = undefined
    }

    stop(id?: string) {
        if (id === undefined || this.pending?.id === id) this.pending = undefined
        for (const [key, entry] of this.children) if (id === undefined || key === id) {
            this.children.delete(key)
            entry.child.kill()
        }
    }

    reconcile() {
        for (const [id, entry] of this.children) {
            const plugin = this.options.store.nativeHelperOwner(id)
            if (plugin?.directory !== entry.directory || plugin.nativeHelper?.sha256 !== entry.sha256) this.stop(id)
        }
    }

    async revoke(id: string) {
        this.stop(id)
        const owner = this.options.store.nativeHelperOwner(id)
        if (owner?.nativeHelper) await this.options.store.setNativeHelper(owner)
    }

    async invoke(window: BrowserWindow, id: string, action: 'status' | 'wake'): Promise<NativeHelperResult> {
        const {store, dialog, profile, packaged, surface} = this.options
        let owner = store.nativeHelperOwner(id)
        const widget = surface(window, id)
        if (!owner || widget === false) return denied
        const {manifest} = owner
        const entries = widget === null
            ? [...Object.values(manifest.views ?? {}), ...manifest.pages?.map(page => page.entry) ?? []]
            : [widget]
        const urls = entries.map(path => `${pluginOrigin(id)}/${path.split('/').map(encodeURIComponent).join('/')}`)
        const contents = window.webContents
        const matches = (frame: WebFrameMain) => !frame.isDestroyed() && !frame.detached &&
            frame.parent === contents.mainFrame && urls.includes(frame.url.split('#')[0])
        if (action === 'status') {
            if (!contents.mainFrame.frames.some(matches)) return denied
            return {ok: true, status: !owner.nativeHelper ? 'unbound' : this.children.has(id) ? 'running' : 'bound'}
        }
        const gesture = gestures.get(contents)
        gestures.delete(contents)
        if (action !== 'wake' || !gesture || performance.now() - gesture.time > 2000 || !window.isFocused() ||
            !window.isVisible() || contents.focusedFrame !== gesture.frame || !matches(gesture.frame)) return denied
        if (this.pending) return {ok: false, code: 'busy', error: '正在处理助手启动请求，请稍后再试。'}
        const request = this.pending = {id, window}
        const current = () => this.pending === request && !window.isDestroyed() && window.isVisible() &&
            !contents.isDestroyed() && surface(window, id) === widget && matches(gesture.frame) &&
            store.nativeHelperOwner(id) === owner
        try {
            let binding = owner.nativeHelper
            if (!binding) {
                const choice = await dialog.showOpenDialog(window, {
                    title: '选择本机助手', properties: ['openFile', 'noResolveAliases'],
                    filters: [{name: '单文件 Node.js 助手', extensions: ['cjs']}]
                })
                if (!current()) return denied
                if (choice.canceled || choice.filePaths.length !== 1) return {ok: false, code: 'cancelled', error: '已取消选择助手。'}
                const file = await readNativeHelper(choice.filePaths[0], profile).catch(() => null)
                if (!current()) return denied
                if (!file) return {ok: false, code: 'unsupported', error: '请选择插件目录外的独立 .cjs 文件，不能使用链接，文件上限为 16 MiB。'}
                const response = await dialog.showMessageBox(window, {
                    type: 'warning', title: '授权本机助手', buttons: ['拒绝', '授权并启动'], defaultId: 0, cancelId: 0,
                    message: `允许插件 ${id} 唤醒此助手吗？`,
                    detail: `助手具有当前用户的完整本机权限，可读写文件、联网和运行其他程序。只授权自己核验过的单文件助手。\n\n` +
                        `插件版本 ${manifest.version.replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, '')}\n文件 ${file.path}\nSHA-256 ${file.sha256}\n\n` +
                        '授权后，点击该插件的界面即可唤醒此助手。可在宿主的插件管理中解除绑定。'
                })
                if (!current()) return denied
                if (response.response !== 1) return {ok: false, code: 'denied', error: '未授权此插件唤醒本机助手。'}
                binding = {path: file.path, sha256: file.sha256}
                owner = await store.setNativeHelper(owner, binding)
            }
            const file = await readNativeHelper(binding.path, profile).catch(() => null)
            if (!current()) return denied
            if (!file || file.path !== binding.path || file.sha256 !== binding.sha256) {
                await this.revoke(id)
                return {ok: false, code: 'changed', error: '助手文件已变化或不可用，已解除绑定，请重新核验后再选择。'}
            }
            if (this.children.has(id)) return {ok: true, status: 'running'}
            const {child, started} = startNativeHelper(file.bytes, profile, packaged)
            this.children.set(id, {directory: owner.directory, sha256: binding.sha256, child})
            child.once('close', () => {
                if (this.children.get(id)?.child === child) this.children.delete(id)
            })
            if (!await started || !current()) {
                if (this.children.get(id)?.child === child) this.stop(id)
                return failed
            }
            return {ok: true, status: 'started'}
        } catch {
            return failed
        } finally {
            if (this.pending === request) this.pending = undefined
        }
    }
}
