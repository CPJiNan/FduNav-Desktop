import type {AccountState, Result, Theme} from '../shared/accounts'
import {createHost} from '../shared/host'
import type {PluginDragRegion, PluginManifest, PluginRoute, PluginViewState} from '../shared/plugins'
import type {
    BrowserOptions,
    CaptureOptions,
    CaptureResult,
    ExternalRequest,
    IdentityProvider,
    MediaOpenOptions,
    MediaOpenResult,
    SessionResponse
} from '../shared/plugin-access'
import type {WidgetBounds, WidgetState} from '../shared/plugin-widgets'
import type {PluginLlmRequest} from '../shared/plugin-llm'
import type {Location} from '../shared/plugin-router'
import type {TaskProgress} from '../shared/plugin-tasks'
import type {PluginConnection} from './connection'

export interface HostEvents {
    'host:backend.ready': void
    'host:account.changed': AccountState
    'host:theme.changed': Theme
    'host:router.changed': Location
    'host:router.open': PluginRoute
    'host:view.changed': PluginViewState
    'host:widgets.changed': WidgetState
    'host:window.maximized': boolean
    'host:tasks.progress': { taskId: string; progress: TaskProgress }
    'host:tasks.finished': { taskId: string }
    'host:agenda.changed': void
    'host:daily.changed': void
    'host:chat.changed': import('../shared/chat').ChatPushState
    'host:preferences.messages-changed': import('../shared/message-preferences').MessagePreferences
    'host:settings.sidebar-changed': import('../shared/general-settings').SidebarItem[]
    'host:notices.changed': void
    'host:notices.unread-changed': { username: string | null; unread: boolean }
    'host:notices.summary-queue-changed': import('../shared/notices').SummaryTask[]
    'host:plugins.download-progress': import('../shared/plugins').PluginDownloadProgress
    'host:plugins.open-manager': import('../shared/plugins').OpenPluginManagerEvent
    'host:plugins.navigate-main': import('../shared/plugin-widgets').WidgetNavigateEvent
}

type Request = <T>(method: string, ...args: unknown[]) => Promise<Result<T>>
type Listener = (value: unknown) => void

export class Events {
    private readonly topics = new Map<string, Set<Listener>>()

    on<T>(topic: string, callback: (value: T) => void) {
        const listeners = this.topics.get(topic) ?? new Set<Listener>()
        const handler = (value: unknown) => callback(value as T)
        listeners.add(handler)
        this.topics.set(topic, listeners)
        return () => {
            if (listeners.delete(handler) && !listeners.size) this.topics.delete(topic)
        }
    }

    receive(topic: string, value: unknown) {
        for (const callback of [...this.topics.get(topic) ?? []]) {
            try {
                Promise.resolve(callback(value)).catch(() => undefined)
            } catch {
                continue
            }
        }
    }

    clear() {
        this.topics.clear()
    }
}

export function createContext(manifest: PluginManifest, connection: Pick<PluginConnection, 'request'>, events: Events) {
    const request: Request = async <T>(method: string, ...args: unknown[]) => {
        try {
            return await connection.request(method, args) as Result<T>
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '插件请求失败。'} as const
        }
    }
    const id = manifest.id
    const host = createHost((channel, input) => request('host', channel, input),
        (channel, listener) => events.on('host:' + channel.replace(':', '.'), listener))

    function service<T extends object>(target: string, signal?: AbortSignal): T {
        return new Proxy({} as T, {
            get(_, key) {
                if (typeof key !== 'string' || key === 'then') return
                return async (...args: unknown[]) => {
                    const token = crypto.randomUUID()
                    const cancel = () => void request('cancel', token)
                    if (signal?.aborted) return {ok: false, error: '调用已取消。'}
                    signal?.addEventListener('abort', cancel, {once: true})
                    try {
                        return await request('call', target, key, args, token)
                    } finally {
                        signal?.removeEventListener('abort', cancel)
                    }
                }
            }
        })
    }

    function collection<T>(domain: string) {
        return {
            get: <V extends T = T>(key: string) => request<V | null>('storage', domain, 'get', key),
            set: (key: string, value: T) => request<void>('storage', domain, 'set', key, value),
            delete: (key: string) => request<void>('storage', domain, 'delete', key),
            keys: () => request<string[]>('storage', domain, 'keys'),
            clear: () => request<void>('storage', domain, 'clear')
        }
    }

    const topic = (name: string) => name.startsWith('host:') ? name : 'internal:' + name

    function on<K extends keyof HostEvents>(name: K, callback: (value: HostEvents[K]) => void): () => void
    function on<T>(name: string, callback: (value: T) => void): () => void
    function on<T>(name: string, callback: (value: T) => void) {
        return events.on(topic(name), callback)
    }

    function once<K extends keyof HostEvents>(name: K, callback: (value: HostEvents[K]) => void): () => void
    function once<T>(name: string, callback: (value: T) => void): () => void
    function once<T>(name: string, callback: (value: T) => void) {
        const off = events.on<T>(topic(name), value => {
            off()
            return callback(value)
        })
        return off
    }

    const widget = (action: string, id: string, options?: object) => request<WidgetState>('widget', action, {id, ...options})
    return {
        plugin: {id, manifest},
        host,
        services: {
            self: <T extends object>(signal?: AbortSignal) => service<T>(id, signal),
            use: <T extends object>(target: string, signal?: AbortSignal) => service<T>(target, signal)
        },
        events: {
            on,
            once,
            emit: (name: string, value?: unknown) => request<void>('emit', name, value),
            publish: (name: string, value?: unknown) => request<void>('publish', name, value),
            subscribe: <T>(publisher: string, name: string, callback: (value: T) => void) =>
                events.on('public:' + publisher + ':' + name, callback)
        },
        storage: {...collection<unknown>('storage'), secrets: collection<string>('secret')},
        tasks: {
            start: (type: string, input?: unknown) => host.tasks.start({pluginId: id, type, input}),
            get: (taskId: string) => host.tasks.get({pluginId: id, taskId}),
            list: () => host.tasks.list(id),
            cancel: (taskId: string) => host.tasks.cancel({pluginId: id, taskId})
        },
        sessions: {
            status: (provider: IdentityProvider) => request<{
                signedIn: boolean;
                status: string;
                account: string | null
            }>('session', 'auth.status', provider),
            fetch: (input: ExternalRequest) =>
                request<SessionResponse>('session', 'net.fetch', {
                    ...input,
                    requestId: input.requestId ?? crypto.randomUUID()
                }),
            abort: (requestId: string) => request<void>('session', 'net.abort', requestId),
            media: (input: MediaOpenOptions) => request<MediaOpenResult>('session', 'media.open', input),
            open: (input: BrowserOptions | { sessionId: string; url: string }) =>
                request<{ sessionId: string }>('session', 'browser.open', input),
            waitForReturn: (sessionId: string, url: string) => request<void>('session', 'browser.waitForReturn', {
                sessionId,
                url
            }),
            capture: (sessionId: string, options: CaptureOptions) => request<CaptureResult>('session', 'browser.capture', {
                sessionId,
                options
            }),
            close: (sessionId: string) => request<void>('session', 'browser.close', sessionId)
        },
        window: {
            selectFiles: (multiple = false) => request<string[]>('dialog', 'open', multiple),
            saveFile: (name: string, content?: Uint8Array) => request<string | null>('dialog', 'save', name, content),
            widgets: {
                open: (id: string) => widget('open', id),
                close: (id: string) => widget('close', id),
                show: (id: string) => widget('show', id),
                hide: (id: string) => widget('hide', id),
                getState: (id: string) => widget('getState', id),
                list: () => request<WidgetState[]>('widget', 'list'),
                setLocked: (id: string, locked: boolean) => widget('setLocked', id, {locked}),
                setAlwaysOnTop: (id: string, enabled: boolean) => widget('setAlwaysOnTop', id, {enabled}),
                setBounds: (id: string, bounds: WidgetBounds) => widget('setBounds', id, {bounds}),
                setIgnoreMouseEvents: (ignore: boolean) => request<void>('widget', 'setIgnoreMouseEvents', {ignore}),
                getWorkArea: () => request<WidgetBounds>('widget', 'getWorkArea')
            }
        },
        router: {open: (route: PluginRoute) => request<void>('navigate', route)},
        model: {
            status: () => request<boolean>('model', 'status'),
            complete: (input: PluginLlmRequest) => request<string>('model', 'complete', input),
            cancel: (requestId: string) => request<boolean>('model', 'cancel', requestId),
            async stream(input: PluginLlmRequest, callback: (text: string) => void) {
                const dispose = events.on('stream:' + input.requestId, callback)
                try {
                    return await request<string>('model', 'stream', input)
                } finally {
                    dispose()
                }
            }
        }
    }
}

export function pageControls(connection: Pick<PluginConnection, 'request'>) {
    const local = async <T>(action: string, ...args: unknown[]): Promise<Result<T>> => {
        try {
            return await connection.request('ui', [action, ...args]) as Result<T>
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '页面调用失败。'}
        }
    }
    return {
        route: (action: string, path?: string) => local<Location>('route', action, path),
        ui: {
            mount: (route: PluginRoute, region: PluginDragRegion) => local<void>('mount', route, region),
            setRegion: (region: PluginDragRegion) => local<void>('region', region),
            unmount: () => local<void>('unmount'),
            showOriginal: () => local<void>('original')
        },
        window: {
            minimize: () => local<void>('minimize'),
            toggleMaximize: () => local<void>('toggleMaximize'),
            isMaximized: () => local<boolean>('isMaximized'),
            close: () => local<void>('close'),
            setDragRegions: (regions: PluginDragRegion[]) => local<void>('drag', regions)
        }
    }
}
