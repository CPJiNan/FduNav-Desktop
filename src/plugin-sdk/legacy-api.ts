import type {
    PluginDragRegion,
    PluginManifestV2,
    PluginRoute,
    PluginServices,
    PluginSettingRoute,
    PluginSurface,
    PluginViewState
} from '../shared/plugins'
import {hostChannels, operations, type OverrideName} from '../shared/host'
import type {Result} from '../shared/accounts'
import type {TaskProgress, TaskSnapshot} from '../shared/plugin-tasks'
import type {WidgetBounds, WidgetState} from '../shared/plugin-widgets'
import type {PluginLlmRequest} from '../shared/plugin-llm'
import type {
    BrowserOptions,
    CaptureOptions,
    CaptureResult,
    ExternalRequest,
    IdentityProvider,
    MediaOpenOptions,
    MediaOpenResult
} from '../shared/plugin-access'
import {validHostLabel} from '../shared/hostname'
import type {BackendContext, TaskHandler} from './backend'
import {PluginConnection, type Transport} from './connection'
import {createContext, Events, pageControls} from './context'

const v2Only = [
    'appInfo.check', 'appInfo.openBuilds', 'accounts.onChanged', 'accounts.onThemeChanged',
    'llm.listProfiles', 'llm.activateProfile', 'llm.removeProfile', 'plugins.openWidget', 'plugins.getGithubProxy',
    'plugins.testGithubProxy', 'plugins.setGithubProxy', 'plugins.checkUpdates', 'plugins.updatePlugin'
] as const
type Services = Omit<PluginServices, 'app' | 'tasks' | 'plugins'> & {
    appInfo: PluginServices['app']
    plugins: Omit<PluginServices['plugins'], 'get'> & {
        get(startup?: boolean): ReturnType<PluginServices['plugins']['get']>
    }
}
type Permission = keyof Services | 'tasks' | 'widgets' | 'llmGenerate'
export type AccessPermission =
    'net'
    | 'browser'
    | 'browser-session'
    | 'capture'
    | 'service-read'
    | 'service-write'
    | 'file-upload'
    | 'file-download'
    | 'file-save'
    | 'resource-open'
    | IdentityProvider
type ServiceMethod<T> = Extract<keyof T, string>
type PluginMember = Exclude<{
    [S in keyof Services]: `${S}.${ServiceMethod<Services[S]>}`
}[keyof Services], typeof v2Only[number]>
export type PluginMethod<T extends PluginMember> = T extends `${infer S extends keyof Services}.${infer M}`
    ? M extends keyof Services[S] ? Services[S][M] : never : never
export type PluginArguments<T extends PluginMember> = Parameters<Extract<PluginMethod<T>, (...args: never[]) => unknown>>
export type PluginReturn<T extends PluginMember> = ReturnType<Extract<PluginMethod<T>, (...args: never[]) => unknown>>
export type PluginOperation = Exclude<PluginMember, `${string}.on${string}`>
export type PluginEvent = Exclude<PluginMember, PluginOperation>

export const pluginOverrides = [
    'calendar.list', 'calendar.save', 'calendar.remove', 'calendar.syncExams',
    'chat.get', 'chat.send', 'chat.retry',
    'library.crowding', 'notices.list', 'notices.detail', 'notices.summarize',
    'timetable.cached', 'timetable.get', 'todos.list', 'todos.save', 'todos.remove', 'weather.forecast'
] as const satisfies readonly OverrideName[]
export type PluginOverride = typeof pluginOverrides[number]

export interface LegacyManifest extends Omit<PluginManifestV2, 'apiVersion' | 'main'> {
    apiVersion: 1
    main?: never
    permissions: Permission[]
    accessPermissions?: AccessPermission[]
    hostPermissions?: string[]
    operations?: {
        entry: string
        overrides?: PluginOverride[]
        commands?: string[]
        tasks?: string[]
    }
}

const permissions = new Set([...Object.keys(hostChannels).filter(name => name !== 'app'), 'appInfo', 'widgets', 'llmGenerate'])
const access = new Set<AccessPermission>([
    'net', 'browser', 'browser-session', 'capture', 'service-read', 'service-write', 'file-upload', 'file-download',
    'file-save', 'resource-open', 'fudan-uis', 'campus-forum'
])

function validHost(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 300) return false
    if (value === 'https://*.fudan.edu.cn' || value === 'https://*.fduhole.com') return true
    try {
        const url = new URL(value)
        const labels = url.hostname.split('.')
        const tld = labels.pop()
        return url.protocol === 'https:' && url.origin === value && !!tld && /^[a-z]{2,63}$/.test(tld) &&
            tld !== 'localhost' && tld !== 'local' && labels.length > 0 && labels.every(validHostLabel)
    } catch {
        return false
    }
}

export function legacyManifest(input: Record<string, unknown>, base: Omit<PluginManifestV2, 'apiVersion' | 'main'>,
                               validate: {
                                   entry(value: unknown): string
                                   local(value: unknown): value is string
                                   task(value: unknown): value is string
                                   list<T>(value: unknown, valid: (item: unknown) => item is T, label: string): T[]
                               }): LegacyManifest {
    const {entry, local, task, list} = validate
    if (input.main !== undefined) throw new Error('插件后台入口需要 API 2。')
    const allowed = list(input.permissions, (v): v is Permission => typeof v === 'string' && permissions.has(v), '服务权限')
    if (base.widgets?.length && !allowed.includes('widgets')) throw new Error('桌面组件权限无效。')
    let operations: LegacyManifest['operations']
    if (input.operations !== undefined) {
        if (!input.operations || typeof input.operations !== 'object' || Array.isArray(input.operations)) throw new Error('插件的操作配置无效。')
        const declared = input.operations as Record<string, unknown>
        const overrides = list(declared.overrides, (v): v is PluginOverride =>
            pluginOverrides.some(name => name === v), '操作覆盖')
        if (overrides.some(name => !allowed.includes(name.split('.')[0] as Permission))) throw new Error('覆盖操作需要声明对应的服务权限。')
        const commands = list(declared.commands, local, '命令')
        const tasks = list(declared.tasks, task, '任务类型')
        if (tasks.length && !allowed.includes('tasks')) throw new Error('后台任务需要声明 tasks 权限。')
        if (!overrides.length && !commands.length && !tasks.length) throw new Error('插件需至少声明一项覆盖操作、命令或任务。')
        operations = {entry: entry(declared.entry), overrides, commands, tasks}
    }
    if (!Object.keys(base.views ?? {}).length && !base.pages?.length && !base.widgets?.length && !operations) {
        throw new Error('插件需提供界面、页面、组件或操作。')
    }
    return {
        ...base, apiVersion: 1, permissions: allowed, operations,
        hostPermissions: list(input.hostPermissions, validHost, '外部域名'),
        accessPermissions: list(input.accessPermissions, (v): v is AccessPermission =>
            typeof v === 'string' && access.has(v as AccessPermission), '外部访问权限')
    }
}

export interface ServiceRequest {
    service: string
    operation: string
    requestId: string
    params?: Record<string, string>
}

export interface RemoteFile {
    id: string
    name: string
}

export interface FileContent {
    bytes: Uint8Array
    type: string
}

export interface FileSaveRequest {
    requestId: string
    suggestedName: string
    content: FileContent
}

export interface FileSaveResult {
    saved: boolean
}

export interface PluginAccess {
    media: {
        open(options: MediaOpenOptions): Promise<MediaOpenResult>
    }
    transfer: {
        upload<T = unknown>(request: ServiceRequest): Promise<T | null>
        download(request: ServiceRequest): Promise<FileContent>
        save(request: FileSaveRequest): Promise<FileSaveResult>
    }
    net: {
        request<T = unknown>(request: ServiceRequest): Promise<T>
        fetch(request: ExternalRequest): Promise<{
            status: number;
            ok: boolean;
            headers: Record<string, string>;
            body: unknown
        }>
        abort(requestId: string): Promise<void>
    }
    browser: {
        openResource(request: ServiceRequest): Promise<void>
        open(options: BrowserOptions | { sessionId: string; url: string }): Promise<{ sessionId: string }>
        waitForReturn?(sessionId: string, url: string): Promise<void>
        captureResponses(sessionId: string, options: CaptureOptions): Promise<CaptureResult>
        close(sessionId: string): Promise<void>
    }
    auth: {
        getStatus(provider: IdentityProvider): Promise<{ signedIn: boolean; status: string; account?: string | null }>
    }
}

export interface PluginWidgetsAPI {
    open(id: string): Promise<WidgetState>

    close(id: string): Promise<WidgetState>

    show(id: string): Promise<WidgetState>

    hide(id: string): Promise<WidgetState>

    getState(id: string): Promise<WidgetState>

    setLocked(id: string, locked: boolean): Promise<WidgetState>

    onChanged(callback: (state: WidgetState) => void): Promise<() => void>

    setBounds(id: string, bounds: WidgetBounds): Promise<WidgetState>

    list(): Promise<WidgetState[]>

    setDragRegions(regions: PluginDragRegion[]): Promise<void>

    setAlwaysOnTop(id: string, enabled: boolean): Promise<WidgetState>

    getWorkArea(): Promise<WidgetBounds>

    setIgnoreMouseEvents(ignore: boolean): Promise<void>
}

export interface PluginLlmAPI {
    status(): Promise<boolean>

    complete(input: PluginLlmRequest): Promise<string>

    stream(input: PluginLlmRequest, onDelta: (text: string) => void): Promise<string>

    cancel(requestId: string): Promise<boolean>
}

export type NativeHelperResult =
    | { ok: true; status: 'unbound' | 'bound' | 'running' | 'started' }
    | { ok: false; code: 'cancelled' | 'denied' | 'changed' | 'busy' | 'failed' | 'unsupported'; error: string }

export interface PluginCapabilities {
    settings?: true
    nativeHelper?: true
}

export interface LegacyHandshake {
    type: 'fdunav:connect'
    apiVersion: 1
    pluginId: string
    surface: PluginSurface | 'operations'
    state: PluginViewState
    capabilities?: PluginCapabilities
}

export type PluginOverrides = {
    [K in PluginOverride]?: (...args: PluginArguments<K>) => PluginReturn<K> | Awaited<PluginReturn<K>>
}

type EventCallback<T extends PluginEvent> = Extract<PluginArguments<T>[0], (...args: never[]) => void>

export type PluginTaskSnapshot = Omit<TaskSnapshot, 'state'> & { state: TaskSnapshot['state'] | 'queued' | 'pending' }

export interface PluginClient extends PluginAccess {
    widgets: PluginWidgetsAPI
    llm: PluginLlmAPI
    readonly pluginId: string
    readonly surface: PluginSurface | 'operations'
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
        list(): Promise<PluginTaskSnapshot[]>
        get(taskId: string): Promise<PluginTaskSnapshot | null>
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

export function legacyClient(handshake: LegacyHandshake, port: Transport, options: {
    overrides?: PluginOverrides
    commands?: Record<string, (...args: unknown[]) => unknown>
} = {}): PluginClient {
    let state = handshake.state
    let lastSubscription = 0
    const subscribers = new Map<number, (...args: never[]) => void>()
    const stateListeners = new Set<(state: PluginViewState) => void>()
    const streamListeners = new Map<string, (text: string) => void>()
    const connection = new PluginConnection(port, (method, [name, args]) => {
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
    const access = <T, >(name: string, input: unknown) => connection.request('access', [name, input]) as Promise<T>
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
            waitForReturn: (sessionId, url) => access('browser.waitForReturn', {sessionId, url}),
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
        ready: () => connection.signal('ready'),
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
    return client
}

type OperationRequest = { id: string; method: 'command' | 'override'; name: string; args: unknown[] }
type Task = { taskId: string; type: string; input: unknown }
type PendingTask = {
    item: Task
    taken: boolean
    progress: Parameters<TaskHandler>[1]['progress']
    finish(result: Result<unknown>): void
}

const success = <T>(data: T): Result<T> => ({ok: true, data})
const failure = (error: string): Result<never> => ({ok: false, error})

async function unwrap<T>(result: Promise<Result<T>>) {
    const value = await result
    if (!value.ok) throw new Error(value.error)
    return value.data
}

function overrideArguments(name: PluginOverride, input: unknown) {
    if (input === undefined) return []
    if (input === null || typeof input !== 'object') return [input]
    const value = input as Record<string, unknown>
    if (name === 'chat.send') return [value.text, {sourceMode: value.sourceMode}]
    if (name === 'chat.retry') return [value.turnId, value.text]
    if (name === 'notices.summarize') {
        const {force, ...notice} = value
        return [notice, force]
    }
    return [input]
}

function operationServices(ctx: BackendContext, config: NonNullable<LegacyManifest['operations']>) {
    const pending = new Map<string, {
        send(): void
        next?: (input: unknown) => Promise<Result<unknown>>
        finish(result: Result<unknown>): void
    }>()
    const tasks = new Map<string, PendingTask>()
    let page: string | undefined

    function invoke(method: OperationRequest['method'], name: string, args: unknown[], next?: (input: unknown) => Promise<Result<unknown>>) {
        const id = crypto.randomUUID()
        const request = {id, method, name, args}
        return new Promise<Result<unknown>>(resolve => {
            let timer = setTimeout(() => {
                pending.delete(id)
                resolve(next ? next(undefined) : failure('插件工作页未就绪。'))
            }, 8_000)

            function finish(result: Result<unknown>) {
                clearTimeout(timer)
                pending.delete(id)
                resolve(result)
            }

            function send() {
                clearTimeout(timer)
                timer = setTimeout(() => finish(failure('插件操作超时。')), 55_000)
                void ctx.events.emit('legacy.invoke', {page, request}).then(result => {
                    if (!result.ok) finish(result)
                })
            }

            pending.set(id, {send, next, finish})
            if (page) send()
        })
    }

    const queues = new Map<string, Promise<Result<unknown>>>()
    for (const name of config.overrides ?? []) {
        ctx.services.override(name, (input, next) => {
            const run = () => invoke('override', name, overrideArguments(name, input), next as (value: unknown) => Promise<Result<unknown>>)
            const previous = queues.get(name)
            const result = previous ? previous.then(run) : run()
            queues.set(name, result)
            return result.finally(() => {
                if (queues.get(name) === result) queues.delete(name)
            }) as ReturnType<typeof next>
        })
    }
    for (const type of config.tasks ?? []) {
        ctx.tasks.register(type, (input, {taskId, signal, progress}) => new Promise(resolve => {
            const cancel = () => finish(failure('任务已取消。'))

            function finish(result: Result<unknown>) {
                signal.removeEventListener('abort', cancel)
                tasks.delete(taskId)
                resolve(result)
            }

            tasks.set(taskId, {item: {taskId, type, input}, progress, finish, taken: false})
            if (signal.aborted) cancel()
            else signal.addEventListener('abort', cancel, {once: true})
        }))
    }

    function detach() {
        page = undefined
        for (const call of pending.values()) call.finish(failure('插件工作页已关闭。'))
        for (const task of tasks.values()) if (task.taken) task.finish(failure('插件工作页已关闭。'))
    }

    ctx.plugin.signal.addEventListener('abort', detach, {once: true})
    return {
        async attach(id: string) {
            if (id === page) return success(undefined)
            if (page) detach()
            page = id
            for (const call of pending.values()) call.send()
            return success(undefined)
        },
        async detach(id: string) {
            if (id === page) detach()
            return success(undefined)
        },
        async reply(sender: string, id: string, result: Result<unknown>) {
            if (sender === page) pending.get(id)?.finish(result)
            return success(undefined)
        },
        async original(sender: string, id: string, input: unknown) {
            const call = pending.get(id)
            if (sender !== page || !call?.next) return failure('原始调用已结束。')
            return call.next(input)
        },
        async command(name: string, args: unknown[]) {
            if (!config.commands?.includes(name) || !Array.isArray(args)) return failure('插件命令无效或尚未声明。')
            return invoke('command', name, args)
        },
        async queued() {
            return success([...tasks.values()].filter(task => !task.taken).map(task => task.item.taskId))
        },
        async take() {
            const task = [...tasks.values()].find(item => !item.taken)
            if (task) task.taken = true
            return success(task?.item ?? null)
        },
        async progress(id: string, progress: TaskProgress) {
            const task = tasks.get(id)
            if (!task?.taken) return failure('任务未执行。')
            return task.progress(progress)
        },
        async finish(id: string, result: Result<unknown>) {
            const task = tasks.get(id)
            if (!task?.taken) return failure('任务未执行。')
            task.finish(result)
            return success(undefined)
        }
    }
}

export function activateLegacy(ctx: BackendContext) {
    const {manifest} = ctx.plugin
    if (manifest.apiVersion !== 1) throw new Error('插件版本无效。')
    ctx.services.provideDailyReport(user => ctx.storage.get<string>('daily-report:' + user))
    if (manifest.operations) ctx.services.expose(operationServices(ctx, manifest.operations))
}

type Context = ReturnType<typeof createContext>
type Controls = ReturnType<typeof pageControls>
type Invoke = (method: string, args: unknown[]) => Promise<unknown>

function legacyState(manifest: LegacyManifest, state: PluginViewState): PluginViewState {
    return {
        ...state,
        pages: state.pages?.filter(item => item.pluginId !== manifest.id),
        mail: manifest.permissions.includes('mail') ? state.mail : undefined,
        notice: manifest.permissions.includes('notices') ? state.notice : undefined
    }
}

export function legacyHandshake(manifest: LegacyManifest, surface: LegacyHandshake['surface'],
                                state: PluginViewState, settings: boolean): LegacyHandshake {
    return {
        type: 'fdunav:connect', apiVersion: 1, pluginId: manifest.id, surface,
        state: legacyState(manifest, state), capabilities: settings ? {settings: true} : {}
    }
}

function member(ctx: Context, manifest: LegacyManifest, name: string, subscription: boolean) {
    const [domain, method, ...rest] = name.split('.')
    const service = domain === 'appInfo' ? 'app' : domain
    if (rest.length || !method || method.startsWith('on') !== subscription || domain === 'tasks' || v2Only.some(key => name === key) ||
        !manifest.permissions.includes(domain as Permission) || !Object.hasOwn(ctx.host, service)) {
        throw new Error('插件服务无效。')
    }
    const api = ctx.host[service as keyof PluginServices]
    const fn: unknown = Object.getOwnPropertyDescriptor(api, method)?.value
    if (typeof fn !== 'function') throw new Error('插件服务无效。')
    return name === 'plugins.get' ? () => ctx.host.plugins.get() : fn
}

function subscribe(ctx: Context, manifest: LegacyManifest, name: string, publish: (...args: unknown[]) => void) {
    if (name === 'page.navigate') return ctx.events.on('host:router.open', publish)
    if (name === 'window.maximized') return ctx.events.on('host:window.maximized', publish)
    if (name === 'widgets.changed' && manifest.permissions.includes('widgets')) {
        return ctx.events.on('host:widgets.changed', state => {
            if (state.pluginId === manifest.id) publish(state)
        })
    }
    return member(ctx, manifest, name, true)(publish) as () => void
}

function checkOrigin(manifest: LegacyManifest, value: string) {
    const url = new URL(value)
    if (url.username || url.password || url.protocol !== 'https:' || !manifest.hostPermissions?.some(origin =>
        origin === url.origin || origin.startsWith('https://*.') && !url.port && url.hostname.endsWith(origin.slice(9)))) {
        throw new Error('目标地址不在当前会话范围内')
    }
}

async function accessRequest(ctx: Context, manifest: LegacyManifest, name: string, input: unknown) {
    const sessions = ctx.sessions

    function requireAccess(key: AccessPermission) {
        if (!manifest.accessPermissions?.includes(key)) throw new Error('插件缺少所需权限')
    }

    if (name === 'auth.status') {
        requireAccess(input as IdentityProvider)
        return unwrap(sessions.status(input as IdentityProvider))
    }
    if (name === 'net.abort') {
        requireAccess('net')
        return unwrap(sessions.abort(input as string))
    }
    if (name === 'net.fetch' || name === 'media.open') {
        const req = input as ExternalRequest
        requireAccess('net')
        checkOrigin(manifest, req.url)
        if (req.auth) requireAccess(req.auth)
        if (req.sessionId !== undefined) {
            requireAccess('browser')
            requireAccess('browser-session')
        }
        return name === 'net.fetch' ? unwrap(sessions.fetch(req)) : unwrap(sessions.media(req))
    }
    if (name.startsWith('browser.') && name !== 'browser.openResource') requireAccess('browser')
    if (name === 'browser.close') return unwrap(sessions.close(input as string))
    if (name === 'browser.capture') {
        requireAccess('capture')
        const {sessionId, options} = input as { sessionId: string; options: CaptureOptions }
        return unwrap(sessions.capture(sessionId, options))
    }
    if (name === 'browser.waitForReturn' || name === 'browser.open') {
        const options = input as BrowserOptions | { sessionId: string; url: string }
        checkOrigin(manifest, options.url)
        if ('sessionId' in options) {
            requireAccess('browser-session')
            if (name === 'browser.waitForReturn') return unwrap(sessions.waitForReturn(options.sessionId, options.url))
        } else {
            if (options.capture) requireAccess('capture')
            if (options.auth) requireAccess(options.auth)
            for (const origin of options.allowedOrigins) checkOrigin(manifest, origin)
        }
        return unwrap(sessions.open(options))
    }
    if (name === 'transfer.save') {
        requireAccess('file-save')
        const file = input as FileSaveRequest
        if (!file || typeof file.requestId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(file.requestId) || typeof file.suggestedName !== 'string' ||
            file.suggestedName.length > 180 || typeof file.content?.type !== 'string' || file.content.type.length > 100 ||
            !(file.content.bytes instanceof Uint8Array)) throw new Error('保存参数无效。')
        return {saved: !!await unwrap(ctx.window.saveFile(file.suggestedName, file.content.bytes))}
    }
    throw new Error('API 2 不支持该服务操作。')
}

function widgetRequest(ctx: Context, controls: Controls, name: string, input: unknown) {
    const widgets = ctx.window.widgets
    const value = input as { id: string; locked: boolean; bounds: WidgetBounds; enabled: boolean; ignore: boolean }
    switch (name) {
        case 'list':
            return unwrap(widgets.list())
        case 'open':
        case 'close':
        case 'show':
        case 'hide':
        case 'getState':
            return unwrap(widgets[name](value.id))
        case 'setLocked':
            return unwrap(widgets.setLocked(value.id, value.locked))
        case 'setAlwaysOnTop':
            return unwrap(widgets.setAlwaysOnTop(value.id, value.enabled))
        case 'setBounds':
            return unwrap(widgets.setBounds(value.id, value.bounds))
        case 'setIgnoreMouseEvents':
            return unwrap(widgets.setIgnoreMouseEvents(value.ignore))
        case 'getWorkArea':
            return unwrap(widgets.getWorkArea())
        case 'setDragRegions':
            return unwrap(controls.window.setDragRegions(input as PluginDragRegion[]))
        default:
            throw new Error('桌面组件参数无效。')
    }
}

type Operations = ReturnType<typeof operationServices>

async function taskRequest(ctx: Context, backend: Operations, background: boolean, name: string, input: unknown) {
    const value = input as {
        taskId: string;
        type: string;
        input: unknown;
        progress: TaskProgress;
        error?: string;
        result?: unknown
    }
    switch (name) {
        case 'start':
            return unwrap(ctx.tasks.start(value.type, value.input))
        case 'list':
        case 'get': {
            const result = name === 'list' ? await unwrap(ctx.tasks.list()) : await unwrap(ctx.tasks.get(value.taskId))
            if (!result || ctx.plugin.manifest.apiVersion !== 1 || !ctx.plugin.manifest.operations?.tasks?.length) return result
            const queued = await unwrap(backend.queued())
            const snapshot = (task: TaskSnapshot): PluginTaskSnapshot => task.state === 'running' && queued.includes(task.taskId)
                ? {...task, state: 'queued', startedAt: undefined} : task
            return Array.isArray(result) ? result.map(snapshot) : snapshot(result)
        }
        case 'cancel':
            return unwrap(ctx.tasks.cancel(value.taskId))
    }
    if (!background) throw new Error('此操作仅限插件后台工作页。')
    if (name === 'take') return unwrap(backend.take())
    if (name === 'progress') return unwrap(backend.progress(value.taskId, value.progress))
    if (name === 'finish') return unwrap(backend.finish(value.taskId,
        value.error === undefined ? success(value.result) : failure(value.error)))
    throw new Error('未知的任务操作。')
}

export function legacyPage(manifest: LegacyManifest, surface: LegacyHandshake['surface'], port: Transport,
                           invoke: Invoke, ready: () => void, close: () => void) {
    const events = new Events()
    const subscriptions = new Map<number, () => void>()
    let started = false
    const page = crypto.randomUUID()
    const active = new Map<string, string>()
    const background = surface === 'operations'
    const ctx = createContext(manifest, {
        request(method, args) {
            const name = method === 'host' && typeof args[0] === 'string' && operations.get(args[0])
            const id = name && active.get(name)
            return id ? backend.original(page, id, args[1]) : invoke(method, args)
        }
    }, events)
    const backend = ctx.services.self<Operations>()
    const controls = pageControls({request: invoke})

    async function handle(method: string, [key, input]: unknown[]) {
        if (method === 'unsubscribe' && typeof key === 'number') {
            subscriptions.get(key)?.()
            subscriptions.delete(key)
            return
        }
        if (typeof key !== 'string') throw new Error('插件请求无效。')
        if (method === 'call' && Array.isArray(input)) return member(ctx, manifest, key, false)(...input)
        if (method === 'subscribe' && typeof input === 'number' && Number.isSafeInteger(input) && input > 0 && !subscriptions.has(input)) {
            subscriptions.set(input, subscribe(ctx, manifest, key, (...args) => connection.signal('subscription', {
                id: input,
                args
            })))
            return
        }
        if (method === 'storage' || method === 'secrets') {
            const store = method === 'storage' ? ctx.storage : ctx.storage.secrets
            if (key === 'get') return unwrap(store.get(input as string))
            if (key === 'set') {
                const value = input as { key: string; value: string }
                return unwrap(store.set(value.key, value.value))
            }
            if (key === 'delete') return unwrap(store.delete(input as string))
            if (key === 'clear' || key === 'keys') return unwrap<unknown>(store[key]())
        }
        if (method === 'access') {
            if (key === 'transfer.save' && (!started || background || surface.startsWith('widget.'))) {
                throw new Error('当前插件页面无法保存文件。')
            }
            return accessRequest(ctx, manifest, key, input)
        }
        if (method === 'nativeHelper') return {ok: false, code: 'unsupported', error: 'API 2 不支持本机助手。'}
        if (method === 'widgets' && manifest.permissions.includes('widgets')) return widgetRequest(ctx, controls, key, input)
        if (method === 'llm' && manifest.permissions.includes('llmGenerate')) {
            const request = input as PluginLlmRequest
            if (key === 'status') return unwrap(ctx.model.status())
            if (key === 'complete') return unwrap(ctx.model.complete(request))
            if (key === 'cancel') return unwrap(ctx.model.cancel(input as string))
            if (key === 'stream') return unwrap(ctx.model.stream(request,
                text => connection.signal('llm-delta', {requestId: request.requestId, text})))
        }
        if (method === 'tasks' && manifest.permissions.includes('tasks')) return taskRequest(ctx, backend, background, key, input)
        if (method === 'command' && Array.isArray(input)) return unwrap(backend.command(key, input))
        if (method === 'navigate') {
            const route = key.startsWith('plugin.') && !key.includes('/') ? 'plugin.' + manifest.id + '/' + key.slice(7) : key
            return unwrap(ctx.router.open(route as PluginRoute))
        }
        if (method === 'settings' || method === 'page') {
            if (method === 'settings' && key === 'open') return unwrap(ctx.router.open(input as PluginSettingRoute))
            if (key === 'showOriginal') return unwrap(controls.ui.showOriginal())
            if (key === 'open' || key === 'mount') {
                const {route, region} = input as { route: PluginRoute; region: PluginDragRegion }
                return unwrap(controls.ui.mount(route, region))
            }
            if (key === 'region') return unwrap(controls.ui.setRegion(input as PluginDragRegion))
            if (key === 'close') return unwrap(controls.ui.unmount())
        }
        if (method === 'window') {
            if (key === 'openPluginManager') return unwrap(ctx.host.plugins.openManager({host: true}))
            if (key === 'setDragRegions') return unwrap(controls.window.setDragRegions(input as PluginDragRegion[]))
            if (key === 'isMaximized' || key === 'minimize' || key === 'toggleMaximize' || key === 'close') {
                return unwrap<unknown>(controls.window[key]())
            }
        }
        throw new Error('插件请求无效。')
    }

    const connection = new PluginConnection(port, handle, signal => {
        if (signal !== 'ready' || started) return
        started = true
        if (background) {
            const attach = () => void backend.attach(page)
            ctx.events.on('host:backend.ready', attach)
            attach()
        }
        ready()
    }, () => {
        if (background) void backend.detach(page)
        events.clear()
        for (const unsubscribe of subscriptions.values()) unsubscribe()
        subscriptions.clear()
        close()
    })
    if (background) ctx.events.on<{ page: string; request: OperationRequest }>('legacy.invoke', async message => {
        if (message.page !== page) return
        const {id, method, name, args} = message.request
        if (method === 'override') active.set(name, id)
        let result: Result<unknown>
        try {
            const value = await connection.request(method, [name, args], 55_000)
            result = method === 'override' ? value as Result<unknown> : success(value)
        } catch (error) {
            result = failure(error instanceof Error ? error.message : '插件操作失败。')
        } finally {
            if (active.get(name) === id) active.delete(name)
        }
        await backend.reply(page, id, result)
    })
    return {
        close: () => connection.close(),
        signal(topic: string, value?: unknown) {
            if (topic === 'host:view.changed') connection.signal('state', legacyState(manifest, value as PluginViewState))
            events.receive(topic, value)
        }
    }
}
