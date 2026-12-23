import type {BrowserWindow, dialog, WebContents, WebFrameMain} from 'electron'
import type {ChildProcess} from 'node:child_process'
import type {NativeHelperDetails, NativeHelperResult} from '../shared/plugin-native-helper'
import {pluginOrigin} from '../shared/plugins.ts'
import {readNativeHelper, startNativeHelper} from './native-helper-process.ts'
import type {PluginStore} from './plugin-store'

const gestures = new WeakMap<WebContents, { frame: WebFrameMain; time: number }>()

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
    store: Pick<PluginStore, 'nativeHelperOwner' | 'setNativeHelper' | 'readBundledHelper'>
    dialog: Pick<typeof dialog, 'showOpenDialog'>
    confirm: (window: BrowserWindow, details: NativeHelperDetails, signal: AbortSignal) => Promise<boolean>
    profile: string
    packaged: boolean
    surface: (window: BrowserWindow, id: string) => string | null | false
}

type Owner = NonNullable<ReturnType<PluginStore['nativeHelperOwner']>>
type Binding = NonNullable<Owner['nativeHelper']>

function matchFrame(contents: WebContents, owner: Owner, widget: string | null) {
    const {manifest} = owner
    const id = manifest.id
    const entries = widget === null
        ? [...Object.values(manifest.views ?? {}), ...manifest.pages?.map(page => page.entry) ?? []]
        : [widget]
    const urls = entries.map(path => `${pluginOrigin(id)}/${path.split('/').map(encodeURIComponent).join('/')}`)
    return (frame: WebFrameMain) => !frame.isDestroyed() && !frame.detached &&
        frame.parent === contents.mainFrame && urls.includes(frame.url.split('#')[0])
}

function takeGesture(window: BrowserWindow, matches: (frame: WebFrameMain) => boolean) {
    const contents = window.webContents
    const gesture = gestures.get(contents)
    gestures.delete(contents)
    if (!gesture || performance.now() - gesture.time > 2000 || !window.isFocused() || !window.isVisible() ||
        contents.focusedFrame !== gesture.frame || !matches(gesture.frame)) return
    return gesture.frame
}

const denied: NativeHelperResult = {ok: false, code: 'denied', error: '请在已启用的插件界面中点击唤醒。'}
const failed: NativeHelperResult = {ok: false, code: 'failed', error: '本机助手未能启动，请检查助手文件和运行环境。'}
const changedPackage: NativeHelperResult = {ok: false, code: 'changed', error: '随附助手已变化或不可用，请从可信来源重新安装插件。'}

export class PluginNativeHelpers {
    private readonly options: Options
    private pending?: { id: string; window: BrowserWindow; controller: AbortController }
    private readonly children = new Map<string, { directory: string; sha256: string; child: ChildProcess }>()

    constructor(options: Options) {
        this.options = options
    }

    private cancelPending() {
        this.pending?.controller.abort()
        this.pending = undefined
    }

    cancelWindow(window: BrowserWindow) {
        if (this.pending?.window === window) this.cancelPending()
    }

    stop(id?: string) {
        if (id === undefined || this.pending?.id === id) this.cancelPending()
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

    private async authorize(window: BrowserWindow, owner: Owner, current: () => boolean,
                            signal: AbortSignal): Promise<Binding | NativeHelperResult> {
        const {dialog, store, profile} = this.options
        const {manifest} = owner
        const {id, nativeHelper: bundled} = manifest
        let binding: Binding
        let source: string
        if (bundled) {
            const file = await store.readBundledHelper(owner).catch(() => null)
            if (!current()) return denied
            if (!file) return changedPackage
            binding = {entry: bundled.entry, sha256: file.sha256}
            source = owner.helperSource ?? '已安装的插件包（原始来源未记录）'
        } else {
            const choice = await dialog.showOpenDialog(window, {
                title: '选择本机助手', properties: ['openFile', 'noResolveAliases'],
                filters: [{name: '单文件 Node.js 助手', extensions: ['cjs']}]
            })
            if (!current()) return denied
            if (choice.canceled || choice.filePaths.length !== 1) return {
                ok: false, code: 'cancelled', error: '已取消选择助手。'
            }
            const file = await readNativeHelper(choice.filePaths[0], profile).catch(() => null)
            if (!current()) return denied
            if (!file) return {
                ok: false, code: 'unsupported',
                error: '请选择插件目录外的独立 .cjs 文件，不能使用链接，文件上限为 16 MiB。'
            }
            binding = {path: file.path, sha256: file.sha256}
            source = '手动选择的外部文件'
        }
        const approved = await this.options.confirm(window, {
            id, name: manifest.name, version: manifest.version, source,
            file: 'entry' in binding ? binding.entry : binding.path, sha256: binding.sha256
        }, signal)
        if (!current()) return denied
        if (!approved) return {ok: false, code: 'denied', error: '未授权此插件唤醒本机助手。'}
        return binding
    }

    private async launch(owner: Owner, current: () => boolean): Promise<NativeHelperResult> {
        const {store, profile} = this.options
        const {id, nativeHelper: bundled} = owner.manifest
        const binding = owner.nativeHelper
        if (!binding || !current()) return denied
        const file = await ('entry' in binding
            ? store.readBundledHelper(owner)
            : readNativeHelper(binding.path, profile)).catch(() => null)
        if (!current()) return denied
        if (!file || file.sha256 !== binding.sha256 ||
            ('entry' in binding ? binding.entry !== bundled?.entry : !!bundled || file.path !== binding.path)) {
            await this.revoke(id)
            if (bundled) return changedPackage
            return {ok: false, code: 'changed', error: '助手文件已变化或不可用，已解除绑定，请重新核验后再选择。'}
        }
        return this.runVerified(owner, file.bytes, current)
    }

    private async runVerified(owner: Owner, bytes: Buffer, current: () => boolean): Promise<NativeHelperResult> {
        const {profile, packaged} = this.options
        const {id} = owner.manifest
        const binding = owner.nativeHelper
        if (!binding || !current()) return denied
        if (this.children.has(id)) return {ok: true, status: 'running'}
        const {child, started} = startNativeHelper(bytes, profile, packaged, 'entry' in binding)
        this.children.set(id, {directory: owner.directory, sha256: binding.sha256, child})
        child.once('close', () => {
            if (this.children.get(id)?.child === child) this.children.delete(id)
        })
        if (!await started || !current()) {
            if (this.children.get(id)?.child === child) this.stop(id)
            return failed
        }
        return {ok: true, status: 'started'}
    }

    private status(owner: Owner): NativeHelperResult {
        const running = this.children.has(owner.manifest.id)
        return {
            ok: true, status: !owner.nativeHelper ? 'unbound' : running ? 'running' : 'bound',
            ...(owner.manifest.nativeHelper ? {bundled: true as const} : {})
        }
    }

    async invoke(window: BrowserWindow, id: string, action: unknown): Promise<NativeHelperResult> {
        if (window.isDestroyed()) return denied
        const {store, surface} = this.options
        const contents = window.webContents
        let owner = store.nativeHelperOwner(id)
        const widget = surface(window, id)
        if (!owner || widget === false) {
            if (action !== 'status') gestures.delete(contents)
            return denied
        }
        const matches = matchFrame(contents, owner, widget)
        if (action === 'status') return contents.mainFrame.frames.some(matches) ? this.status(owner) : denied
        const frame = takeGesture(window, matches)
        if (action !== 'wake' || !frame) return denied
        if (this.pending) return {ok: false, code: 'busy', error: '正在处理助手启动请求，请稍后再试。'}
        const request = this.pending = {id, window, controller: new AbortController()}
        const current = () => this.pending === request && !window.isDestroyed() && window.isVisible() &&
            !contents.isDestroyed() && surface(window, id) === widget && matches(frame) &&
            store.nativeHelperOwner(id) === owner
        try {
            if (!owner.nativeHelper) {
                const binding = await this.authorize(window, owner, current, request.controller.signal)
                if ('ok' in binding) return binding
                if (!current()) return denied
                owner = await store.setNativeHelper(owner, binding)
            }
            return await this.launch(owner, current)
        } catch {
            return failed
        } finally {
            if (this.pending === request) this.pending = undefined
        }
    }
}
