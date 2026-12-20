import {
    app,
    BrowserWindow,
    dialog,
    type IpcMainInvokeEvent,
    type MenuItemConstructorOptions,
    screen,
    type WebContents
} from 'electron'
import {join} from 'node:path'
import {
    type BuiltinPage,
    type BuiltinSetting,
    pluginBuiltinPages,
    pluginBuiltinSettings,
    type PluginManifest,
    type PluginRoute,
    type PluginState
} from '../shared/plugins'
import {
    minWidgetHeight,
    minWidgetWidth,
    type PluginWidget,
    validDragRegion,
    validWidgetBounds,
    type WidgetBounds,
    type WidgetHostContext,
    type WidgetPreferences,
    type WidgetState
} from '../shared/plugin-widgets'
import type {AppDatabase} from './database'
import {asRecord, authorizeWidgetChannel} from './plugin-widget-authorization'
import {restrictPluginNavigation} from './plugin-navigation'
import {observeNativeHelperInput} from './plugin-native-helper'

interface Entry {
    pluginId: string
    widget: PluginWidget
    permissionSignature: string
    preferences: WidgetPreferences
    window: BrowserWindow | null
    loading?: Promise<void>
    timer?: ReturnType<typeof setTimeout>
    revision: number
}

function record(input: unknown): Record<string, unknown> {
    const value = asRecord(input)
    if (!value) throw new Error('桌面组件参数无效。')
    return value
}

function permissionSignature(manifest: PluginManifest): string {
    return JSON.stringify({
        permissions: [...manifest.permissions].sort(),
        accessPermissions: [...manifest.accessPermissions ?? []].sort(),
        hostPermissions: [...manifest.hostPermissions ?? []].sort()
    })
}

function validRoute(value: unknown): value is PluginRoute {
    if (typeof value !== 'string') return false
    if (value.startsWith('page.')) return pluginBuiltinPages.includes(value.slice(5) as BuiltinPage)
    if (value.startsWith('settings.')) {
        const setting = value.slice(9)
        return setting === 'plugins' || pluginBuiltinSettings.includes(setting as BuiltinSetting)
    }
    return /^plugin\.[a-z][a-z0-9-]{0,47}$/.test(value)
}

export class PluginWidgetManager {
    private readonly entries = new Map<string, Entry>()
    private disposed = false
    private restoreEpoch = 0

    constructor(private readonly db: AppDatabase, private readonly plugins: () => PluginState,
                private readonly mainWindow: () => BrowserWindow | null, private readonly prepareTray: () => void,
                private readonly changed: () => void, private readonly cancelRequests: (sender: WebContents, window: BrowserWindow) => void,
                private readonly navigateMain?: (route: PluginRoute, pluginId: string) => void) {
    }

    list(pluginId?: string): WidgetState[] {
        if (this.disposed) return []
        let state: PluginState
        try {
            state = this.plugins()
        } catch {
            return []
        }
        if (state.safeMode) return []
        return state.installed.flatMap(item => item.enabled && (!pluginId || item.manifest.id === pluginId)
            ? (item.manifest.widgets ?? []).map(widget => this.state(this.entry(item.manifest.id, widget.id))) : [])
    }

    owner(sender: WebContents): Entry | undefined {
        return [...this.entries.values()].find(entry => entry.window && !entry.window.isDestroyed() && entry.window.webContents === sender)
    }

    context(sender?: WebContents): WidgetHostContext {
        const entry = sender && this.owner(sender)
        if (!entry) throw new Error('桌面组件窗口不可用。')
        return {manifest: this.manifest(entry.pluginId), widget: entry.widget, state: this.state(entry)}
    }

    async invoke(pluginId: string, action: string, input: unknown, sender?: WebContents) {
        this.manifest(pluginId)
        const owner = sender && this.owner(sender)
        if (owner && owner.pluginId !== pluginId) throw new Error('组件归属无效。')
        if (action === 'list') return this.list(pluginId)
        if (action === 'getWorkArea') {
            const bounds = owner?.window && !owner.window.isDestroyed() ? owner.window.getBounds() : screen.getPrimaryDisplay().workArea
            const area = screen.getDisplayMatching(bounds).workArea
            return {x: area.x, y: area.y, width: area.width, height: area.height}
        }
        if (action === 'setDragRegions') {
            if (!owner || owner.preferences.locked || !owner.preferences.visible) throw new Error('当前组件不能设置拖动区域。')
            if (!Array.isArray(input) || input.length > 16 || !Array.from(input).every(validDragRegion)) {
                throw new Error('窗口拖动区域无效。')
            }
            return null
        }
        if (action === 'setIgnoreMouseEvents') {
            if (!owner || owner.preferences.locked || !owner.preferences.visible) throw new Error('当前组件不能更改鼠标穿透状态。')
            const value = record(input)
            if (typeof value.ignore !== 'boolean') throw new Error('鼠标穿透参数无效。')
            if (owner.window && !owner.window.isDestroyed()) {
                owner.window.setIgnoreMouseEvents(value.ignore, {forward: true})
            }
            return null
        }
        if (action === 'navigate') {
            const ownerUnavailable = () => owner && (owner.preferences.locked || !owner.preferences.visible)
            if (ownerUnavailable()) throw new Error('组件已锁定。')
            const value = record(input)
            if (!validRoute(value.route)) throw new Error('目标页面无效。')
            this.navigateMain?.(value.route, pluginId)
            return null
        }
        const value = record(input)
        const entry = this.entry(pluginId, value.id)
        if (action === 'getState') return this.state(entry)
        const ownerUnavailable = () => owner && (owner.preferences.locked || !owner.preferences.visible)
        if (ownerUnavailable()) throw new Error('组件已锁定。')
        if (action === 'open' || action === 'show') return this.show(entry)
        if (action === 'setLocked') {
            if (typeof value.locked !== 'boolean') throw new Error('锁定状态无效。')
            if (entry.preferences.locked && !value.locked) {
                const window = this.mainWindow()
                const options = {
                    type: 'question' as const, title: '解锁桌面组件',
                    message: `允许解锁「${entry.widget.title}」吗？`, buttons: ['取消', '解锁'], defaultId: 0, cancelId: 0
                }
                const result = await (window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))
                this.manifest(pluginId)
                if (!this.current(entry) || (sender && sender.isDestroyed()) ||
                    (owner && (!this.current(owner) || ownerUnavailable() || this.owner(sender) !== owner))) {
                    throw new Error('桌面组件状态已变化。')
                }
                if (result.response !== 1) return this.state(entry)
            }
            return this.lock(entry, value.locked)
        }
        if (entry.preferences.locked) throw new Error('请由用户在托盘中解锁组件。')
        if (action === 'hide') return this.hide(entry)
        if (action === 'close') return this.close(entry)
        if (action === 'setBounds') {
            if (!validWidgetBounds(value.bounds)) throw new Error('窗口位置或尺寸无效。')
            entry.preferences.bounds = this.clamp(value.bounds)
            if (entry.window && !entry.window.isDestroyed()) {
                entry.window.setBounds(entry.preferences.bounds)
                entry.preferences.bounds = entry.window.getBounds()
            }
            this.persist(entry)
            return this.publish(entry)
        }
        if (action === 'setAlwaysOnTop') {
            if (typeof value.enabled !== 'boolean') throw new Error('置顶状态无效。')
            entry.preferences.alwaysOnTop = value.enabled
            this.apply(entry)
            this.persist(entry)
            return this.publish(entry)
        }
        throw new Error('未知桌面组件操作。')
    }

    authorize(event: IpcMainInvokeEvent, channel: string, input: unknown): boolean {
        const owner = this.owner(event.sender)
        if (!owner || event.senderFrame !== event.sender.mainFrame) return false
        try {
            return authorizeWidgetChannel(this.manifest(owner.pluginId), owner.preferences.locked || !owner.preferences.visible, channel, input)
        } catch {
            return false
        }
    }

    trayItems(): MenuItemConstructorOptions[] {
        const states = this.list()
        if (!states.length) return []
        return [{
            label: '桌面组件', submenu: states.map(state => ({
                label: state.title,
                submenu: [
                    {
                        label: state.visible ? '隐藏' : '显示', click: () => {
                            const entry = this.entry(state.pluginId, state.id)
                            if (this.state(entry).visible) this.hide(entry)
                            else void this.show(entry).catch(console.error)
                        }
                    },
                    {
                        label: state.locked ? '解锁' : '锁定', click: () => {
                            const entry = this.entry(state.pluginId, state.id)
                            this.lock(entry, !entry.preferences.locked)
                        }
                    },
                    {label: '关闭', enabled: state.open, click: () => this.close(this.entry(state.pluginId, state.id))}
                ]
            }))
        }]
    }

    async restore() {
        const epoch = ++this.restoreEpoch
        for (const state of this.list()) {
            if (this.disposed || epoch !== this.restoreEpoch) return
            try {
                const entry = this.entry(state.pluginId, state.id)
                if (entry.preferences.visible) await this.show(entry, false)
            } catch (error) {
                console.error('无法恢复桌面组件', error)
            }
        }
    }

    closePlugin(pluginId: string, remove = false) {
        for (const [key, entry] of this.entries) if (entry.pluginId === pluginId) {
            this.close(entry)
            this.entries.delete(key)
        }
        if (remove) this.db.removePluginWidgetPreferences(pluginId)
        this.changed()
    }

    reconcile(restoreChanged = false) {
        const state = this.plugins()
        if (state.safeMode) this.restoreEpoch++
        const replacements: Entry[] = []
        for (const [key, entry] of [...this.entries]) {
            const installed = state.installed.find(item => item.enabled && item.manifest.id === entry.pluginId)
            const widget = installed?.manifest.widgets?.find(item => item.id === entry.widget.id)
            const valid = !state.safeMode && installed !== undefined && widget !== undefined && installed.manifest.permissions.includes('widgets')
            if (valid && JSON.stringify(widget) === JSON.stringify(entry.widget) &&
                permissionSignature(installed.manifest) === entry.permissionSignature) continue

            const reopen = valid && restoreChanged && entry.preferences.visible
            this.close(entry, state.safeMode || reopen)
            this.entries.delete(key)
            if (reopen) replacements.push(this.entry(entry.pluginId, entry.widget.id))
        }
        this.changed()
        for (const entry of replacements) {
            if (this.current(entry) && entry.preferences.visible) {
                void this.show(entry, false).catch((error: unknown) => {
                    console.error('无法恢复桌面组件', error)
                })
            }
        }
    }

    reloadPages() {
        if (this.disposed) return
        this.reconcile(true)
        for (const entry of this.entries.values()) {
            const window = entry.window
            if (window && !window.isDestroyed() && !window.webContents.isDestroyed() && !entry.loading) {
                window.webContents.reload()
            }
        }
    }

    broadcast(channel: string) {
        for (const entry of this.entries.values()) if (entry.window && !entry.window.isDestroyed()) entry.window.webContents.send(channel)
    }

    dispose() {
        this.disposed = true
        this.suspend()
    }

    suspend() {
        this.restoreEpoch++
        for (const entry of this.entries.values()) this.close(entry, true)
        this.entries.clear()
    }

    private key(pluginId: string, id: string) {
        return pluginId + '/' + id
    }

    private manifest(pluginId: string): PluginManifest {
        const state = this.plugins()
        const installed = !state.safeMode && state.installed.find(item => item.enabled && item.manifest.id === pluginId)
        if (!installed || !installed.manifest.permissions.includes('widgets')) throw new Error('桌面组件插件不可用。')
        return installed.manifest
    }

    private clamp(bounds: WidgetBounds): WidgetBounds {
        const {workArea: area} = screen.getDisplayMatching(bounds)
        const width = Math.min(bounds.width, area.width), height = Math.min(bounds.height, area.height)
        return {
            width, height, x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
            y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height))
        }
    }

    private entry(pluginId: string, id: unknown): Entry {
        const manifest = this.manifest(pluginId)
        const widget = manifest.widgets?.find(item => item.id === id)
        if (!widget) throw new Error('插件未声明此桌面组件。')
        const key = this.key(pluginId, widget.id)
        const current = this.entries.get(key)
        if (current) return current
        const {workArea: area} = screen.getPrimaryDisplay()
        const width = Math.min(widget.width, area.width), height = Math.min(widget.height, area.height)
        const preferences = this.db.getPluginWidgetPreferences(pluginId, widget.id) ?? {
            visible: false, locked: false, alwaysOnTop: false,
            bounds: {x: area.x + area.width - width - 20, y: area.y + 32, width, height}
        }
        const entry: Entry = {
            pluginId,
            widget,
            permissionSignature: permissionSignature(manifest),
            preferences: {...preferences, bounds: this.clamp(preferences.bounds)},
            window: null,
            revision: 0
        }
        this.entries.set(key, entry)
        return entry
    }

    private state(entry: Entry): WidgetState {
        const window = entry.window && !entry.window.isDestroyed() ? entry.window : null
        return {
            pluginId: entry.pluginId,
            id: entry.widget.id,
            title: entry.widget.title,
            open: window !== null,
            visible: window?.isVisible() ?? false,
            locked: entry.preferences.locked,
            alwaysOnTop: entry.preferences.alwaysOnTop,
            bounds: window ? window.getBounds() : {...entry.preferences.bounds}
        }
    }

    private current(entry: Entry): boolean {
        return !this.disposed && this.entries.get(this.key(entry.pluginId, entry.widget.id)) === entry
    }

    private persist(entry: Entry) {
        this.db.setPluginWidgetPreferences(entry.pluginId, entry.widget.id, entry.preferences)
    }

    private publish(entry: Entry) {
        const state = this.state(entry)
        const windows = new Set([this.mainWindow(), ...[...this.entries.values()]
            .filter(item => item.pluginId === entry.pluginId).map(item => item.window)])
        for (const window of windows) if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
            window.webContents.send('plugins:widget-changed', state)
        }
        this.changed()
        return state
    }

    private saveBounds(entry: Entry) {
        clearTimeout(entry.timer)
        entry.timer = undefined
        if (entry.window && !entry.window.isDestroyed()) {
            entry.preferences.bounds = entry.window.getBounds()
            this.persist(entry)
        }
    }

    private apply(entry: Entry) {
        const window = entry.window
        if (!window || window.isDestroyed()) return
        const {locked, alwaysOnTop} = entry.preferences
        window.setIgnoreMouseEvents(locked)
        if (locked && window.isFocused()) window.blur()
        window.setFocusable(!locked)
        window.setMovable(!locked)
        window.setResizable(!locked)
        window.setAlwaysOnTop(alwaysOnTop)
        window.setSkipTaskbar(true)
    }

    private createWindow(entry: Entry) {
        const manifest = this.manifest(entry.pluginId)
        if ([...this.entries.values()].filter(item => item.window && !item.window.isDestroyed()).length >= 16)
            throw new Error('桌面组件数量已达到上限。')
        const window = new BrowserWindow({
            ...this.clamp(entry.preferences.bounds),
            title: entry.widget.title,
            frame: false,
            transparent: entry.widget.transparent,
            backgroundColor: entry.widget.transparent ? '#00000000' : undefined,
            show: false,
            skipTaskbar: true,
            hasShadow: !entry.widget.transparent,
            resizable: true,
            minWidth: minWidgetWidth,
            minHeight: minWidgetHeight,
            maximizable: false,
            fullscreenable: false,
            webPreferences: {
                preload: join(__dirname, '../preload/index.js'),
                additionalArguments: [
                    '--fdunav-plugin-widget', `--fdunav-widget-permissions=${manifest.permissions.join(',')}`,
                    ...(manifest.accessPermissions?.length ? ['--fdunav-widget-access'] : [])],
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                webviewTag: false,
                navigateOnDragDrop: false,
                backgroundThrottling: false
            }
        })
        entry.window = window
        window.setMenu(null)
        window.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
        window.webContents.on('will-navigate', event => {
            event.preventDefault()
        })
        restrictPluginNavigation(window.webContents, entry.pluginId)
        observeNativeHelperInput(window.webContents)
        window.on('close', event => {
            if (this.disposed) return
            event.preventDefault()
            this.close(entry)
        })
        window.on('closed', () => {
            if (entry.window !== window) return
            clearTimeout(entry.timer)
            entry.timer = undefined
            entry.window = null
            entry.loading = undefined
            entry.revision++
            entry.preferences.visible = false
            this.persist(entry)
            this.publish(entry)
        })
        window.webContents.on('render-process-gone', () => {
            if (entry.window === window) this.close(entry)
        })
        const contents = window.webContents
        contents.on('did-start-navigation', navigation => {
            if (!navigation.isMainFrame || navigation.isSameDocument) return
            this.cancelRequests(contents, window)
            window.setIgnoreMouseEvents(entry.preferences.locked)
        })
        contents.on('destroyed', () => {
            this.cancelRequests(contents, window)
        })
        const moved = () => {
            if (entry.window !== window || window.isDestroyed()) return
            clearTimeout(entry.timer)
            entry.timer = setTimeout(() => {
                if (entry.window !== window || window.isDestroyed()) return
                this.saveBounds(entry)
                this.publish(entry)
            }, 250)
        }
        window.on('move', moved)
        window.on('resize', moved)
        this.apply(entry)
        const url = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
        entry.loading = (url ? window.loadURL(new URL('#plugin-widget', url).href)
            : window.loadFile(join(__dirname, '../renderer/index.html'), {hash: 'plugin-widget'}))
            .finally(() => {
                if (entry.window === window) entry.loading = undefined
            })
        return window
    }

    private async show(entry: Entry, focus = true) {
        if (!this.current(entry)) throw new Error('桌面组件已失效。')
        this.prepareTray()
        const revision = ++entry.revision
        entry.preferences.visible = true
        let window = entry.window
        try {
            this.persist(entry)
            if (!window || window.isDestroyed()) window = this.createWindow(entry)
            await entry.loading
            if (!this.current(entry) || entry.revision !== revision || entry.window !== window || window.isDestroyed()) {
                return this.state(entry)
            }
            this.manifest(entry.pluginId)
            this.apply(entry)
            if (entry.preferences.locked || !focus) window.showInactive()
            else window.show()
            return this.publish(entry)
        } catch (error) {
            if (this.current(entry) && (entry.revision === revision || entry.window === window)) this.close(entry)
            throw error
        }
    }

    private hide(entry: Entry) {
        entry.revision++
        entry.preferences.visible = false
        if (entry.window && !entry.window.isDestroyed()) {
            this.cancelRequests(entry.window.webContents, entry.window)
            this.saveBounds(entry)
            entry.window.hide()
        }
        this.persist(entry)
        return this.publish(entry)
    }

    private close(entry: Entry, preserve = false) {
        const window = entry.window
        entry.revision++
        this.saveBounds(entry)
        entry.window = null
        entry.loading = undefined
        if (window && !window.isDestroyed()) {
            this.cancelRequests(window.webContents, window)
            window.destroy()
        }
        if (!preserve) entry.preferences.visible = false
        this.persist(entry)
        return this.publish(entry)
    }

    private lock(entry: Entry, locked: boolean) {
        entry.preferences.locked = locked
        if (locked && entry.window && !entry.window.isDestroyed()) this.cancelRequests(entry.window.webContents, entry.window)
        this.apply(entry)
        if (!locked && entry.window && !entry.window.isDestroyed() && entry.window.isVisible()) entry.window.focus()
        this.persist(entry)
        return this.publish(entry)
    }
}
