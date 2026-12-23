import type {TaskProgress, TaskSnapshot} from '../shared/plugin-tasks'
import {
    pluginApiVersion,
    type PluginArguments,
    type PluginDragRegion,
    type PluginEvent,
    type PluginManifest,
    type PluginOperation,
    type PluginOverride,
    type PluginReturn,
    type PluginRoute,
    pluginScheme,
    type PluginSettingRoute,
    type PluginSurface,
    type PluginViewState
} from '../shared/plugins'
import {PluginConnection} from './connection'
import type {PluginAccess, ServiceRequest} from '../shared/plugin-access'
import type {PluginWidgetsAPI} from '../shared/plugin-widgets'
import type {PluginLlmAPI, PluginLlmRequest} from '../shared/plugin-llm'
import type {HelperLlmTarget, NativeHelperResult} from '../shared/plugin-native-helper'

export type {TaskSnapshot as PluginTaskSnapshot} from '../shared/plugin-tasks'

export type {
    PluginManifest, PluginViewState, PluginSettingRoute, PluginSettingLink, PluginDragRegion
} from '../shared/plugins'
export type {NativeHelperResult} from '../shared/plugin-native-helper'
export type {PluginWidget, WidgetBounds, WidgetState, PluginWidgetsAPI} from '../shared/plugin-widgets'
export type {PluginLlmMessage, PluginLlmRequest, PluginLlmAPI} from '../shared/plugin-llm'

export interface PluginCapabilities {
    settings?: true
    nativeHelper?: true
    nativeHelperPackage?: true
    helperLlm?: true
}

export interface PluginHandshake {
    type: 'fdunav:connect'
    apiVersion: typeof pluginApiVersion
    pluginId: PluginManifest['id']
    surface: PluginSurface
    state: PluginViewState
    capabilities?: PluginCapabilities
}

export type PluginOverrides = {
    [K in PluginOverride]?: (...args: PluginArguments<K>) => PluginReturn<K> | Awaited<PluginReturn<K>>
}

type EventCallback<T extends PluginEvent> = Extract<PluginArguments<T>[0], (...args: never[]) => void>

export type {
    ExternalRequest, BrowserOptions, CaptureOptions, CaptureRule, CaptureMethod, CaptureResult, CapturedResponse,
    IdentityProvider, PluginAccess, ServiceRequest, RemoteFile, FileContent, FileSaveRequest, FileSaveResult,
    MediaOpenOptions, MediaOpenResult
} from '../shared/plugin-access'

export interface PluginClient extends PluginAccess {
    widgets: PluginWidgetsAPI
    llm: PluginLlmAPI
    readonly pluginId: string
    readonly surface: PluginSurface
    readonly state: PluginViewState
    readonly capabilities: Readonly<PluginCapabilities>
    settings: {
        open(route: PluginSettingRoute): Promise<void>
        showOriginal(): Promise<void>
        mount(route: PluginSettingRoute, region: PluginDragRegion): Promise<void>
        setRegion(region: PluginDragRegion): Promise<void>
        close(): Promise<void>
    }
    nativeHelper: {
        status(): Promise<NativeHelperResult>
        wake(): Promise<NativeHelperResult>
    }
    helperLlm?: {
        status(): Promise<boolean>
        activate(target: HelperLlmTarget): Promise<boolean>
        restore(): Promise<boolean>
    }
    window: {
        minimize(): Promise<void>
        toggleMaximize(): Promise<void>
        close(): Promise<void>
        isMaximized(): Promise<boolean>
        onMaximizedChanged(callback: (maximized: boolean) => void): Promise<() => void>
        setDragRegions(regions: PluginDragRegion[]): Promise<void>
        openPluginManager(): Promise<void>
    }
    pages: {
        open(route: string, region: PluginDragRegion): Promise<void>

        setRegion(region: PluginDragRegion): Promise<void>

        close(): Promise<void>

        onNavigate(callback: (route: PluginRoute) => void): Promise<() => void>
    }
    tasks: {
        start(type: string, input?: unknown): Promise<{ taskId: string }>
        list(): Promise<TaskSnapshot[]>
        get(taskId: string): Promise<TaskSnapshot | null>
        cancel(taskId: string): Promise<{ requested: boolean }>
        take(): Promise<{ taskId: string; type: string; input: unknown } | null>
        progress(taskId: string, progress: TaskProgress): Promise<void>
        finish(taskId: string, outcome: { result?: unknown; error?: string }): Promise<void>
    }
    storage: {
        get<T = unknown>(key: string): Promise<T | null>

        set(key: string, value: unknown): Promise<void>

        delete(key: string): Promise<void>

        clear(): Promise<void>

        keys(): Promise<string[]>
    }
    secrets: {
        get(key: string): Promise<string | null>

        set(key: string, value: string): Promise<void>

        delete(key: string): Promise<void>

        clear(): Promise<void>

        keys(): Promise<string[]>
    }

    ready(): void

    call<T extends PluginOperation>(operation: T, ...args: PluginArguments<T>): PluginReturn<T>

    on<T extends PluginEvent>(event: T, callback: EventCallback<T>): Promise<() => void>

    onState(callback: (state: PluginViewState) => void): () => void

    navigate(route: PluginRoute): Promise<void>

    runCommand<T = unknown>(name: string, ...args: unknown[]): Promise<T>
}

export function connectPlugin(options: {
    overrides?: PluginOverrides
    commands?: Record<string, (...args: unknown[]) => unknown>
} = {}): Promise<PluginClient> {
    return new Promise(resolve => {
        const connect = (event: MessageEvent<(Omit<PluginHandshake, 'type' | 'apiVersion'> & {
            type?: unknown;
            apiVersion?: unknown
        }) | null>) => {
            const handshake = event.data
            if (window.parent === window || event.source !== window.parent || !handshake || handshake.type !== 'fdunav:connect' ||
                handshake.apiVersion !== pluginApiVersion || window.location.protocol !== `${pluginScheme}:` ||
                window.location.hostname !== handshake.pluginId ||
                !event.ports[0]) return
            window.removeEventListener('message', connect)

            let state = handshake.state
            let lastSubscription = 0
            const subscribers = new Map<number, (...args: never[]) => void>()
            const stateListeners = new Set<(state: PluginViewState) => void>()
            const streamListeners = new Map<string, (text: string) => void>()
            const connection = new PluginConnection(event.ports[0], (method, [name, args]) => {
                if (typeof name !== 'string' || !Array.isArray(args)) throw new Error('插件调用参数无效。')
                const handlers = method === 'override' ? options.overrides : method === 'command' ? options.commands : undefined
                const handler: unknown = handlers && Object.getOwnPropertyDescriptor(handlers, name)?.value
                if (typeof handler !== 'function') throw new Error(`插件未实现 ${name}。`)
                return handler(...args)
            }, (name, value) => {
                if (name === 'state') {
                    state = value as PluginViewState
                    for (const listener of stateListeners) listener(state)
                } else if (name === 'subscription') {
                    const {id, args} = value as { id: number; args: never[] }
                    subscribers.get(id)?.(...args)
                } else if (name === 'llm-delta') {
                    const delta = value as { requestId: string; text: string }
                    streamListeners.get(delta.requestId)?.(delta.text)
                }
            })

            async function subscribe(eventName: string, callback: (...args: never[]) => void) {
                const id = ++lastSubscription
                subscribers.set(id, callback)
                try {
                    await connection.request('subscribe', [eventName, id])
                } catch (error) {
                    subscribers.delete(id)
                    throw error
                }
                return () => {
                    if (subscribers.delete(id)) void connection.request('unsubscribe', [id]).catch(() => undefined)
                }
            }

            const windowAction = <T, >(action: string, ...args: unknown[]) => connection.request('window', [action, ...args]) as Promise<T>
            const access = <T, >(name: string, input: unknown) => connection.request('access', [name, input],
                name === 'transfer.upload' ? 35 * 60_000 : undefined) as Promise<T>
            const taskAction = <T, >(action: string, input?: unknown) => connection.request('tasks', [action, input]) as Promise<T>
            const widgetAction = <T, >(action: string, input?: unknown) => connection.request('widgets', [action, input]) as Promise<T>
            const llmAction = <T, >(action: string, input?: unknown) => connection.request('llm', [action, input]) as Promise<T>
            const client: PluginClient = {
                widgets: {
                    open: id => widgetAction('open', {id}),
                    close: id => widgetAction('close', {id}),
                    show: id => widgetAction('show', {id}),
                    hide: id => widgetAction('hide', {id}),
                    getState: id => widgetAction('getState', {id}),
                    setLocked: (id, locked) => widgetAction('setLocked', {id, locked}),
                    onChanged: callback => subscribe('widgets.changed', callback),
                    setBounds: (id, bounds) => widgetAction('setBounds', {id, bounds}),
                    list: () => widgetAction('list'),
                    setDragRegions: regions => widgetAction('setDragRegions', regions),
                    setAlwaysOnTop: (id, enabled) => widgetAction('setAlwaysOnTop', {id, enabled}),
                    getWorkArea: () => widgetAction('getWorkArea'),
                    setIgnoreMouseEvents: ignore => widgetAction('setIgnoreMouseEvents', {ignore})
                },
                llm: {
                    status: () => llmAction('status'),
                    complete: input => llmAction('complete', input),
                    stream: async (input: PluginLlmRequest, onDelta) => {
                        if (streamListeners.has(input.requestId)) throw new Error('模型请求编号重复。')
                        streamListeners.set(input.requestId, onDelta)
                        try {
                            return await llmAction<string>('stream', input)
                        } finally {
                            streamListeners.delete(input.requestId)
                        }
                    },
                    cancel: id => llmAction('cancel', id)
                },
                media: {
                    open: input => access('media.open', input)
                },
                transfer: {
                    upload: <T, >(input: ServiceRequest) => access<T | null>('transfer.upload', input),
                    download: input => access('transfer.download', input),
                    save: input => access('transfer.save', input)
                },
                net: {
                    request: <T, >(input: ServiceRequest) => access<T>('net.request', input),
                    fetch: request => access('net.fetch', request),
                    abort: requestId => access('net.abort', requestId)
                },
                browser: {
                    openResource: input => access('browser.openResource', input),
                    open: options => access('browser.open', options),
                    captureResponses: (sessionId, options) => access('browser.capture', {sessionId, options}),
                    close: sessionId => access('browser.close', sessionId)
                },
                auth: {getStatus: provider => access('auth.status', provider)},
                pluginId: handshake.pluginId,
                surface: handshake.surface,
                capabilities: Object.freeze(handshake.capabilities ?? {}),
                get state() {
                    return state
                },
                ready: () => {
                    connection.signal('ready');
                },
                call: <T extends PluginOperation>(operation: T, ...args: PluginArguments<T>) =>
                    connection.request('call', [operation, args]) as PluginReturn<T>,
                on: subscribe,
                onState: callback => {
                    stateListeners.add(callback)
                    return () => stateListeners.delete(callback)
                },
                navigate: route => connection.request('navigate', [route]) as Promise<void>,
                settings: {
                    open: route => connection.request('settings', ['open', route]) as Promise<void>,
                    showOriginal: () => connection.request('settings', ['showOriginal']) as Promise<void>,
                    mount: (route, region) => connection.request('settings', ['mount', {
                        route,
                        region
                    }]) as Promise<void>,
                    setRegion: region => connection.request('settings', ['region', region]) as Promise<void>,
                    close: () => connection.request('settings', ['close']) as Promise<void>
                },
                nativeHelper: {
                    status: () => connection.request('nativeHelper', ['status']) as Promise<NativeHelperResult>,
                    wake: () => connection.request('nativeHelper', ['wake']) as Promise<NativeHelperResult>
                },
                helperLlm: {
                    status: () => connection.request('helperLlm', ['status']) as Promise<boolean>,
                    activate: target => connection.request('helperLlm', ['activate', target]) as Promise<boolean>,
                    restore: () => connection.request('helperLlm', ['restore']) as Promise<boolean>
                },
                runCommand: <T, >(name: string, ...args: unknown[]) => connection.request('command', [name, args]) as Promise<T>,
                window: {
                    minimize: () => windowAction('minimize'),
                    toggleMaximize: () => windowAction('toggleMaximize'),
                    close: () => windowAction('close'),
                    isMaximized: () => windowAction('isMaximized'),
                    onMaximizedChanged: callback => subscribe('window.maximized', callback),
                    setDragRegions: regions => windowAction('setDragRegions', regions),
                    openPluginManager: () => windowAction('openPluginManager')
                },
                pages: {
                    open: (route, region) => connection.request('page', ['open', {route, region}]) as Promise<void>,
                    setRegion: region => connection.request('page', ['region', region]) as Promise<void>,
                    close: () => connection.request('page', ['close']) as Promise<void>,
                    onNavigate: callback => subscribe('page.navigate', callback)
                },
                tasks: {
                    start: (type, input) => taskAction('start', {type, input}),
                    list: () => taskAction('list'),
                    get: taskId => taskAction('get', {taskId}),
                    cancel: taskId => taskAction('cancel', {taskId}),
                    take: () => taskAction('take'),
                    progress: (taskId, progress) => taskAction('progress', {taskId, progress}),
                    finish: (taskId, outcome) => taskAction('finish', {...outcome, taskId})
                },
                storage: {
                    get: <T, >(key: string) => connection.request('storage', ['get', key]) as Promise<T | null>,
                    set: (key, value) => connection.request('storage', ['set', {key, value}]) as Promise<void>,
                    delete: key => connection.request('storage', ['delete', key]) as Promise<void>,
                    clear: () => connection.request('storage', ['clear']) as Promise<void>,
                    keys: () => connection.request('storage', ['keys']) as Promise<string[]>
                },
                secrets: {
                    get: key => connection.request('secrets', ['get', key]) as Promise<string | null>,
                    set: (key, value) => connection.request('secrets', ['set', {key, value}]) as Promise<void>,
                    delete: key => connection.request('secrets', ['delete', key]) as Promise<void>,
                    clear: () => connection.request('secrets', ['clear']) as Promise<void>,
                    keys: () => connection.request('secrets', ['keys']) as Promise<string[]>
                }
            }
            resolve(client)
        }
        window.addEventListener('message', connect)
    })
}
