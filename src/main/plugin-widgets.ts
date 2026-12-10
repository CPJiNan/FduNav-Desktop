import {app, BrowserWindow, dialog, screen, type IpcMainInvokeEvent, type MenuItemConstructorOptions, type WebContents} from 'electron'
import {join} from 'node:path'
import {type PluginManifest, type PluginPermission, type PluginState, pluginOrigin} from '../shared/plugins'
import {type PluginWidget, type WidgetBounds, type WidgetHostContext, type WidgetPreferences, type WidgetState, validWidgetBounds} from '../shared/plugin-widgets'
import type {AppDatabase} from './database'

interface Entry {
    pluginId: string
    widget: PluginWidget
    preferences: WidgetPreferences
    window: BrowserWindow | null
    loading?: Promise<void>
    timer?: ReturnType<typeof setTimeout>
}

const readChannels = new Set([
    'account:state', 'preferences:get-theme', 'preferences:get-messages', 'app:info', 'calendar:list',
    'todos:list', 'timetable:cached', 'settings:get-general', 'settings:get-notifications', 'llm:get',
    'daily:view', 'daily:settings', 'memory:get', 'memory:export', 'sources:list', 'research:get',
    'chat:get', 'chat:trace', 'chat:trace-event', 'chat:session-trace', 'chat:usage',
    'notices:unread-state', 'notices:get', 'notices:summary-queue', 'mail:accounts', 'mail:drafts',
    'weather:forecast', 'library:crowding', 'campus-card:balance', 'timetable:get',
    'plugins:get', 'plugins:has-readme', 'plugins:readme', 'plugins:storage-get', 'plugins:storage-keys',
    'plugins:secret-get', 'plugins:secret-keys', 'plugins:tasks.list', 'plugins:tasks.get'
])
const services: Record<string, PluginPermission> = {
    account: 'accounts', app: 'appInfo', calendar: 'calendar', todos: 'todos', timetable: 'timetable',
    llm: 'llm', daily: 'dailyReport', memory: 'memory', sources: 'sources', research: 'research',
    treehole: 'research', chat: 'chat', notices: 'notices', mail: 'mail', library: 'library',
    'campus-card': 'campusCard', weather: 'weather', plugins: 'plugins'
}
const notificationChannels = new Set([
    'settings:get-notifications', 'settings:set-notice-reminder-mode', 'settings:set-notice-refresh-interval',
    'settings:set-notice-auto-summary', 'settings:set-calendar-default-reminder', 'settings:set-todo-default-reminder'
])

function record(input: unknown): Record<string, unknown> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('桌面组件参数无效。')
    return input as Record<string, unknown>
}

export class PluginWidgetManager {
    private readonly entries = new Map<string, Entry>()
    private disposed = false

    constructor(private readonly db: AppDatabase, private readonly plugins: () => PluginState,
                private readonly mainWindow: () => BrowserWindow | null, private readonly prepareTray: () => void,
                private readonly changed: () => void, private readonly cancelRequests: (sender: WebContents) => void) {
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
        return {width, height, x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
            y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height))}
    }

    private entry(pluginId: string, id: unknown): Entry {
        const widget = this.manifest(pluginId).widgets?.find(item => item.id === id)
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
        const entry: Entry = {pluginId, widget, preferences: {...preferences, bounds: this.clamp(preferences.bounds)}, window: null}
        this.entries.set(key, entry)
        return entry
    }

    private state(entry: Entry): WidgetState {
        const open = !!entry.window && !entry.window.isDestroyed()
        return {pluginId: entry.pluginId, id: entry.widget.id, title: entry.widget.title, open,
            visible: open && entry.window!.isVisible(), locked: entry.preferences.locked,
            alwaysOnTop: entry.preferences.alwaysOnTop, bounds: open ? entry.window!.getBounds() : {...entry.preferences.bounds}}
    }

    private persist(entry: Entry) {
        this.db.setPluginWidgetPreferences(entry.pluginId, entry.widget.id, entry.preferences)
    }

    private publish(entry: Entry) {
        const state = this.state(entry)
        const windows = new Set([this.mainWindow(), ...[...this.entries.values()].map(item => item.window)])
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
        if (!entry.widget.transparent) window.setResizable(!locked)
        window.setAlwaysOnTop(alwaysOnTop)
        window.setSkipTaskbar(true)
    }

    private async show(entry: Entry, focus = true) {
        if (this.disposed) throw new Error('应用正在退出。')
        this.prepareTray()
        if (!entry.window || entry.window.isDestroyed()) {
            if ([...this.entries.values()].filter(item => item.window && !item.window.isDestroyed()).length >= 16)
                throw new Error('桌面组件数量已达到上限。')
            const window = new BrowserWindow({
                ...this.clamp(entry.preferences.bounds), title: entry.widget.title, frame: false,
                transparent: entry.widget.transparent, backgroundColor: entry.widget.transparent ? '#00000000' : undefined,
                show: false, skipTaskbar: true, hasShadow: !entry.widget.transparent,
                resizable: !entry.widget.transparent, maximizable: false, fullscreenable: false,
                webPreferences: {preload: join(__dirname, '../preload/index.js'), additionalArguments: ['--fdunav-plugin-widget'],
                    contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false}
            })
            entry.window = window
            window.setMenu(null)
            window.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
            window.webContents.on('will-navigate', event => event.preventDefault())
            window.webContents.on('will-frame-navigate', event => {
                const previous = [event.frame?.url, event.initiator?.url].find(url => url?.startsWith('fdunav-plugin://'))
                if (previous && (event.isMainFrame || !event.url.startsWith(pluginOrigin(entry.pluginId) + '/'))) event.preventDefault()
            })
            window.on('close', event => {
                if (this.disposed) return
                event.preventDefault()
                this.close(entry)
            })
            window.on('closed', () => {
                if (entry.window !== window) return
                entry.window = null
                entry.preferences.visible = false
                this.persist(entry)
                this.publish(entry)
            })
            window.webContents.on('render-process-gone', () => this.close(entry))
            const contents = window.webContents
            contents.on('destroyed', () => this.cancelRequests(contents))
            const moved = () => {
                clearTimeout(entry.timer)
                entry.timer = setTimeout(() => {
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
                .catch(error => {
                    if (entry.window === window) this.close(entry)
                    throw error
                }).finally(() => {
                    if (entry.window === window) entry.loading = undefined
                })
        }
        entry.preferences.visible = true
        this.persist(entry)
        await entry.loading
        if (entry.preferences.visible && entry.window && !entry.window.isDestroyed()) {
            this.apply(entry)
            if (entry.preferences.locked || !focus) entry.window.showInactive()
            else entry.window.show()
        }
        return this.publish(entry)
    }

    private hide(entry: Entry) {
        if (entry.window && !entry.window.isDestroyed()) {
            this.cancelRequests(entry.window.webContents)
            this.saveBounds(entry)
            entry.window.hide()
        }
        entry.preferences.visible = false
        this.persist(entry)
        return this.publish(entry)
    }

    private close(entry: Entry, preserve = false) {
        const window = entry.window
        this.saveBounds(entry)
        entry.window = null
        entry.loading = undefined
        if (window && !window.isDestroyed()) {
            this.cancelRequests(window.webContents)
            window.destroy()
        }
        if (!preserve) entry.preferences.visible = false
        this.persist(entry)
        return this.publish(entry)
    }

    private lock(entry: Entry, locked: boolean) {
        entry.preferences.locked = locked
        if (locked && entry.window) this.cancelRequests(entry.window.webContents)
        this.apply(entry)
        if (!locked && entry.window?.isVisible()) entry.window.focus()
        this.persist(entry)
        return this.publish(entry)
    }

    list(pluginId?: string): WidgetState[] {
        if (this.disposed) return []
        let state: PluginState
        try {state = this.plugins()} catch {return []}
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
        if (action === 'setDragRegions') {
            if (!owner || owner.preferences.locked) throw new Error('当前组件不能设置拖动区域。')
            if (!Array.isArray(input) || input.length > 16 || input.some(region => !region ||
                ['x', 'y', 'width', 'height'].some(key => typeof region[key] !== 'number' ||
                    !Number.isFinite(region[key]) || region[key] < 0 || region[key] > 20000))) {
                throw new Error('窗口拖动区域无效。')
            }
            return null
        }
        const value = record(input)
        const entry = this.entry(pluginId, value.id)
        if (action === 'getState') return this.state(entry)
        if (owner?.preferences.locked) throw new Error('组件已锁定。')
        if (action === 'open' || action === 'show') return this.show(entry)
        if (action === 'setLocked') {
            if (typeof value.locked !== 'boolean') throw new Error('锁定状态无效。')
            if (entry.preferences.locked && !value.locked) {
                const window = this.mainWindow()
                const options = {type: 'question' as const, title: '解锁桌面组件',
                    message: `允许解锁「${entry.widget.title}」吗？`, buttons: ['取消', '解锁'], defaultId: 0, cancelId: 0}
                const result = await (window && !window.isDestroyed() ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))
                if (result.response !== 1) return this.state(entry)
                this.manifest(pluginId)
            }
            return this.lock(entry, value.locked)
        }
        if (entry.preferences.locked) throw new Error('请由用户在托盘中解锁组件。')
        if (action === 'hide') return this.hide(entry)
        if (action === 'close') return this.close(entry)
        if (action === 'setBounds') {
            if (!validWidgetBounds(value.bounds)) throw new Error('窗口位置或尺寸无效。')
            entry.preferences.bounds = this.clamp(value.bounds)
            if (entry.window) {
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
            const manifest = this.manifest(owner.pluginId)
            const locked = owner.preferences.locked || !owner.preferences.visible
            if (channel === 'plugins:widget-context') return true
            if (channel === 'plugins:widgets' || channel === 'plugins:llm-generate') {
                const value = record(input)
                const permission = channel === 'plugins:widgets' ? 'widgets' : 'llmGenerate'
                return value.pluginId === owner.pluginId && manifest.permissions.includes(permission) &&
                    (!locked || ['list', 'getState', 'status', 'cancel'].includes(String(value.action)))
            }
            if (locked && !readChannels.has(channel)) return false
            if (channel.startsWith('plugins:storage-') || channel.startsWith('plugins:secret-') ||
                channel === 'plugins:access' || channel.startsWith('plugins:tasks.')) {
                const value = typeof input === 'string' ? input : record(input).pluginId ?? record(input).id
                return value === owner.pluginId && (!channel.startsWith('plugins:tasks.') || manifest.permissions.includes('tasks'))
            }
            const prefix = channel.split(':')[0]
            const permission = prefix === 'settings' ? (notificationChannels.has(channel) ? 'notificationSettings' : 'generalSettings')
                : prefix === 'preferences' ? (channel.endsWith('-theme') ? 'accounts' : 'messagePreferences') : services[prefix]
            return !!permission && manifest.permissions.includes(permission)
        } catch {
            return false
        }
    }

    trayItems(): MenuItemConstructorOptions[] {
        const states = this.list()
        if (!states.length) return []
        return [{label: '桌面组件', submenu: states.map(state => ({
            label: state.title + ' · ' + state.pluginId,
            submenu: [
                {label: state.visible ? '隐藏' : '显示', click: () => {
                    const entry = this.entry(state.pluginId, state.id)
                    if (this.state(entry).visible) this.hide(entry)
                    else void this.show(entry).catch(console.error)
                }},
                {label: state.locked ? '解锁' : '锁定', click: () => {
                    const entry = this.entry(state.pluginId, state.id)
                    this.lock(entry, !entry.preferences.locked)
                }},
                {label: '关闭', enabled: state.open, click: () => this.close(this.entry(state.pluginId, state.id))}
            ]
        }))}]
    }

    async restore() {
        for (const state of this.list()) {
            const entry = this.entry(state.pluginId, state.id)
            if (entry.preferences.visible) await this.show(entry, false).catch(console.error)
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

    reconcile() {
        const state = this.plugins()
        for (const [key, entry] of this.entries) {
            const widget = state.installed.find(item => item.enabled && item.manifest.id === entry.pluginId)
                ?.manifest.widgets?.find(item => item.id === entry.widget.id)
            if (state.safeMode || !widget || JSON.stringify(widget) !== JSON.stringify(entry.widget)) {
                this.close(entry, state.safeMode)
                this.entries.delete(key)
            }
        }
        this.changed()
    }

    broadcast(channel: string) {
        for (const entry of this.entries.values()) if (entry.window && !entry.window.isDestroyed()) entry.window.webContents.send(channel)
    }

    dispose() {
        this.disposed = true
        this.suspend()
    }

    suspend() {
        for (const entry of this.entries.values()) this.close(entry, true)
        this.entries.clear()
    }
}
