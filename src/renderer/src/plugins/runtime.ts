import type {AccountState, Result, Theme} from '../../../shared/accounts'
import type {MessagePreferences} from '../../../shared/message-preferences'
import {
    type IconName,
    type PluginManifest,
    type PluginServices,
    type PluginState,
    type PluginSurface,
    type PluginView
} from '../../../shared/plugins'
import {PluginConnection} from '../../../plugin-sdk/connection'
import {applyTheme} from '../theme'

export interface PluginFrameSpec {
    manifest: PluginManifest
    surface: PluginSurface
    entry: string
    title: string
    icon?: IconName
}

interface Provider {
    frame: PluginFrameSpec
    connected: Promise<void>
    connection?: PluginConnection
    error?: string

    settle(): void
}

type ServiceChange = { type: 'account'; value: AccountState } | { type: 'preferences'; value: MessagePreferences }
type Method = (...args: unknown[]) => unknown
const managerMutations = new Set([
    'plugins.setEnabled', 'plugins.selectApplication', 'plugins.remove', 'plugins.reload',
    'plugins.installFromMarket', 'plugins.installFromArchive', 'plugins.installFromDirectory', 'plugins.installFromUrl'
])

export const emptyPluginState: PluginState = {installed: [], application: null, safeMode: false, issues: []}


export class PluginRuntime {
    readonly views = new Map<PluginView, PluginFrameSpec>()
    readonly pages = new Map<string, PluginFrameSpec>()
    readonly providers = new Map<string, Provider>()
    readonly application?: PluginFrameSpec
    private readonly overrides = new Map<string, Provider>()
    private reloadPending = false
    private readonly listeners = new Set<(change: ServiceChange) => void>()

    constructor(readonly state: PluginState, private readonly services = window.fdunavServices) {
        if (state.safeMode) return
        for (const {manifest, enabled} of state.installed) {
            if (!enabled) continue
            for (const [id, entry] of Object.entries(manifest.views ?? {})) {
                const surface = id as PluginView
                const frame = {manifest, surface, entry, title: manifest.name}
                if (surface !== 'app') this.views.set(surface, frame)
                else if (manifest.id === state.application) this.application = frame
            }
            for (const page of manifest.pages ?? []) this.pages.set(`plugin.${manifest.id}/${page.id}`, {
                manifest, surface: `plugin.${page.id}`, entry: page.entry, title: page.title,
                icon: page.icon ?? 'puzzle'
            })
            if (manifest.operations) {
                let settle!: () => void
                const connected = new Promise<void>(resolve => {
                    settle = resolve
                })
                const provider: Provider = {
                    connected, settle, frame: {
                        manifest, surface: 'operations', entry: manifest.operations.entry, title: manifest.name
                    }
                }
                this.providers.set(manifest.id, provider)
                for (const method of manifest.operations.overrides ?? []) this.overrides.set(method, provider)
            }
        }
    }

    installServices() {
        if (!this.services) return
        for (const [service, api] of Object.entries(this.services)) {
            const facade = Object.fromEntries(Object.entries(api).map(([method, original]) => {
                const operation = `${service}.${method}`
                const provider = this.overrides.get(operation)
                return [method, provider ? (...args: unknown[]) => this.invokeOverride(provider, operation, original as Method, args) : original]
            }))
            Object.assign(window, {[service]: Object.freeze(facade)})
        }
    }

    providerStatus(id: string, connection?: PluginConnection, error?: string) {
        const provider = this.providers.get(id)
        if (!provider) return
        provider.connection = connection
        provider.error = error
        provider.settle()
    }

    async runCommand(manifest: PluginManifest, name: unknown, args: unknown) {
        const provider = this.providers.get(manifest.id)
        if (!provider || typeof name !== 'string' || !manifest.operations?.commands?.includes(name) || !Array.isArray(args)) {
            throw new Error('插件命令无效或尚未声明。')
        }
        await provider.connected
        if (!provider.connection) throw new Error(provider.error ?? '插件命令不可用。')
        return provider.connection.request('command', [name, args], 60_000)
    }

    async tasks(manifest: PluginManifest, action: unknown, input: unknown) {
        if (!manifest.permissions.includes('tasks')) throw new Error('插件缺少任务服务权限。')
        const api = this.services?.tasks
        if (!api) throw new Error('任务服务不可用。')
        const payload = (input ?? {}) as Record<string, unknown>
        switch (action) {
            case 'start': {
                if (typeof payload.type !== 'string') throw new Error('任务类型无效。')
                const result = await api.start({pluginId: manifest.id, type: payload.type, input: payload.input})
                if (!result.ok) throw new Error(result.error)
                return result.data
            }
            case 'list': {
                const result = await api.list(manifest.id)
                if (!result.ok) throw new Error(result.error)
                return result.data
            }
            case 'get': {
                if (typeof payload.taskId !== 'string') throw new Error('任务编号无效。')
                const result = await api.get({pluginId: manifest.id, taskId: payload.taskId})
                if (!result.ok) throw new Error(result.error)
                return result.data
            }
            case 'cancel': {
                if (typeof payload.taskId !== 'string') throw new Error('任务编号无效。')
                const result = await api.cancel({pluginId: manifest.id, taskId: payload.taskId})
                if (!result.ok) throw new Error(result.error)
                return result.data
            }
            case 'take': {
                const result = await api.take(manifest.id)
                if (!result.ok) throw new Error(result.error)
                return result.data
            }
            case 'progress': {
                if (typeof payload.taskId !== 'string' || !payload.progress) throw new Error('进度参数无效。')
                const result = await api.progress({
                    pluginId: manifest.id,
                    taskId: payload.taskId,
                    progress: payload.progress as { step: number; total: number }
                })
                if (!result.ok) throw new Error(result.error)
                return
            }
            case 'finish': {
                if (typeof payload.taskId !== 'string') throw new Error('任务编号无效。')
                if (payload.error !== undefined && typeof payload.error !== 'string') throw new Error('任务结果无效。')
                const result = await api.finish({
                    pluginId: manifest.id,
                    taskId: payload.taskId,
                    result: payload.result,
                    error: typeof payload.error === 'string' ? payload.error : undefined
                })
                if (!result.ok) throw new Error(result.error)
                return
            }
            default:
                throw new Error('未知的任务操作。')
        }
    }

    onServiceChange(listener: (change: ServiceChange) => void) {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    async call(manifest: PluginManifest, name: unknown, args: unknown) {
        if (!Array.isArray(args)) throw new Error('插件服务参数无效。')
        const member = this.serviceMember(manifest, name, false)
        const result = await (name === 'plugins.get' ? member() : member(...args)) as Result<unknown> | undefined
        if (result?.ok) {
            if (name === 'accounts.login' || name === 'accounts.verify' || name === 'accounts.logout') {
                for (const listener of this.listeners) listener({type: 'account', value: result.data as AccountState})
            } else if (name === 'messagePreferences.save') {
                for (const listener of this.listeners) listener({
                    type: 'preferences',
                    value: result.data as MessagePreferences
                })
            } else if (name === 'accounts.setTheme') applyTheme(result.data as Theme)
            else if (!this.reloadPending && typeof name === 'string' && managerMutations.has(name) && result.data) {
                const next = result.data as PluginState
                if (name.startsWith('plugins.install') || this.state.application !== next.application ||
                    this.state.safeMode !== next.safeMode || JSON.stringify(this.state.installed) !== JSON.stringify(next.installed)) {
                    this.reloadPending = true
                    window.setTimeout(() => {
                        window.location.reload()
                    }, 0)
                }
            }
        }
        return result
    }

    subscribe(manifest: PluginManifest, name: unknown, callback: (...args: unknown[]) => void) {
        return this.serviceMember(manifest, name, true)(callback) as () => void
    }

    private async invokeOverride(provider: Provider, operation: string, original: Method, args: unknown[]) {
        await provider.connected
        if (!provider.connection) return original(...args)
        try {
            const result = await provider.connection.request('override', [operation, args], 60_000) as Result<unknown> | null
            if (result && typeof result === 'object' && (result.ok === true && Object.hasOwn(result, 'data') ||
                result.ok === false && typeof result.error === 'string')) return result
            throw new Error('插件返回了无效的操作结果。')
        } catch (error) {
            return {ok: false, error: `${provider.frame.title}：${error instanceof Error ? error.message : '操作失败。'}`}
        }
    }

    private serviceMember(manifest: PluginManifest, name: unknown, subscription: boolean): Method {
        if (typeof name !== 'string') throw new Error('插件服务无效。')
        const parts = name.split('.')
        const [service, method] = parts
        if (service === 'tasks') throw new Error('该服务必须通过专用入口调用。')
        const allowed = manifest.permissions.includes(service as keyof PluginServices)
        const api = this.services?.[service as keyof PluginServices] as Record<string, unknown> | undefined
        if (parts.length !== 2 || !allowed || !api || !method || method.startsWith('on') !== subscription) {
            throw new Error('插件缺少对应服务权限。')
        }
        const member: unknown = Object.getOwnPropertyDescriptor(api, method)?.value
        if (typeof member !== 'function') throw new Error('插件缺少对应服务权限。')
        return member as Method
    }
}
