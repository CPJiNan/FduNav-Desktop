import {utilityProcess, type UtilityProcess} from 'electron'
import {randomUUID} from 'node:crypto'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {PluginConnection} from '../plugin-sdk/connection'
import {canOverride} from '../shared/host'
import type {PluginManifest, PluginState} from '../shared/plugins'
import type {Result} from '../shared/accounts'
import {dependencyOrder} from './plugin-dependencies'
import {isTaskType} from './plugin-manifest'
import {closePluginTasks, finishTask, progressTask, startTask} from './plugin-tasks'
import type {TaskProgress} from '../shared/plugin-tasks'
import type {PluginMessage} from '../shared/desktop'

type Original = (input: unknown) => Promise<Result<unknown>>
type Registration = { overrides: string[]; tasks: string[]; daily: boolean }
type Backend = {
    process: UtilityProcess
    connection: PluginConnection
    manifest: PluginManifest
    registration?: Registration
    originals: Map<string, Original>
    running: Map<string, AbortController>
}

function backendEntry(manifest: PluginManifest) {
    return manifest.apiVersion === 1 ? 'plugin.json' : manifest.main
}

function checked(value: unknown): Result<unknown> {
    if (value && typeof value === 'object' && 'ok' in value &&
        (value.ok === true && 'data' in value || value.ok === false && 'error' in value && typeof value.error === 'string')) {
        return value as Result<unknown>
    }
    return {ok: false, error: '插件未返回有效的 Result。'}
}

export class PluginRuntime {
    private readonly workers = new Map<string, Backend>()
    private readonly overrides = new Map<string, Backend>()
    private readonly calls = new Map<string, AbortController>()
    private readonly failures = new Map<string, string>()
    private queue = Promise.resolve()
    private disposed = false

    constructor(private readonly options: {
        root: string
        state(): PluginState
        asset(id: string, entry: string): Promise<string | null>
        request(id: string, method: string, args: unknown[]): Promise<Result<unknown>>
        publish(message: PluginMessage): void
        release(id: string): void
        changed(): void
    }) {
    }

    get needsRenderer() {
        return [...this.workers.values()].some(({manifest}) => manifest.apiVersion === 1 && manifest.operations)
    }

    snapshot(state: PluginState) {
        const installed = state.installed.map(item => {
            const error = this.failures.get(item.manifest.id)
            return error ? {...item, error} : item
        })
        return {...state, installed, issues: [...state.issues, ...this.failures.values()]}
    }

    sync(reset = false) {
        const update = this.queue.then(async () => {
            if (this.disposed) return
            const state = this.options.state()
            const order = state.safeMode ? [] : dependencyOrder(state.installed)
            const changed = new Set<string>()
            for (const plugin of order) {
                if (reset || backendEntry(plugin) && this.workers.get(plugin.id)?.manifest !== plugin ||
                    Object.keys(plugin.dependencies ?? {}).some(id => changed.has(id))) changed.add(plugin.id)
            }
            for (const worker of [...this.workers.values()].reverse()) {
                if (!order.includes(worker.manifest) || changed.has(worker.manifest.id)) await this.stop(worker)
            }
            this.failures.clear()
            for (const manifest of order) {
                if (this.disposed || this.options.state().safeMode) return
                try {
                    if (Object.keys(manifest.dependencies ?? {}).some(id => this.failures.has(id))) throw new Error('依赖后台不可用。')
                    if (backendEntry(manifest) && !this.workers.has(manifest.id)) await this.start(manifest)
                } catch (error) {
                    const worker = this.workers.get(manifest.id)
                    if (worker) await this.stop(worker)
                    this.failures.set(manifest.id, manifest.name + '：' + (error instanceof Error ? error.message : '后台启动失败。'))
                }
            }
        })
        this.queue = update.catch(() => undefined)
        return update
    }

    async stopAll() {
        for (const worker of [...this.workers.values()].reverse()) await this.stop(worker)
    }

    async dispose() {
        this.disposed = true
        await this.stopAll()
    }

    send({topic, value, target}: PluginMessage) {
        for (const [id, worker] of this.workers) if (!target || target === id) worker.connection.signal(topic, value)
    }

    async dispatch(name: string, input: unknown, original: Original) {
        const worker = this.overrides.get(name)
        if (!worker) return original(input)
        const token = randomUUID()
        worker.originals.set(token, original)
        try {
            return checked(await worker.connection.request('override', [name, input, token]))
        } catch (error) {
            return {ok: false as const, error: error instanceof Error ? error.message : '覆盖调用失败。'}
        } finally {
            worker.originals.delete(token)
        }
    }

    async call(manifest: PluginManifest, [target, key, args, token]: unknown[]) {
        if (typeof target !== 'string' || typeof key !== 'string' || !Array.isArray(args) || typeof token !== 'string' ||
            target !== manifest.id && !Object.hasOwn(manifest.dependencies ?? {}, target)) throw new Error('调用目标无效或未声明依赖。')
        const worker = this.workers.get(target)
        if (!worker?.registration) throw new Error('目标插件后台不可用。')
        const id = manifest.id + ':' + token
        if (this.calls.has(id)) throw new Error('调用标识重复。')
        const controller = new AbortController()
        this.calls.set(id, controller)
        try {
            return checked(await worker.connection.request('call', [key, args], 60000, controller.signal))
        } finally {
            this.calls.delete(id)
        }
    }

    cancel(id: string, token: string) {
        this.calls.get(id + ':' + token)?.abort()
    }

    dailySources() {
        return new Map([...this.workers].flatMap(([id, worker]) => worker.registration?.daily ? [[id, worker.manifest.name] as const] : []))
    }

    async daily(id: string, username: string) {
        const worker = this.workers.get(id)
        if (!worker?.registration?.daily) throw new Error('日报来源不可用。')
        const result = checked(await worker.connection.request('daily', [username]))
        if (!result.ok) throw new Error(result.error)
        return result.data
    }

    startTask(id: string, type: string, input: unknown) {
        const worker = this.workers.get(id)
        if (!worker?.registration?.tasks.includes(type)) throw new Error('插件未注册该任务。')
        const task = startTask(id, type)
        const {taskId} = task
        const controller = new AbortController()
        worker.running.set(taskId, controller)
        void worker.connection.request('task', [type, input, taskId], 2147483647, controller.signal).then(checked,
            () => ({ok: false as const, error: '任务中断。'})).then(result => {
            if (!worker.running.delete(taskId) || this.workers.get(id) !== worker) return
            finishTask(id, taskId, result.ok ? {result: result.data} : {error: result.error || '任务失败。'})
            this.options.publish({target: id, topic: 'host:tasks.finished', value: {taskId}})
        })
        return task
    }

    cancelTask(id: string, taskId: string) {
        this.workers.get(id)?.running.get(taskId)?.abort()
    }

    private async start(manifest: PluginManifest) {
        const {id} = manifest
        const main = backendEntry(manifest)
        const entry = main && await this.options.asset(id, main)
        if (!entry) throw new Error('后台入口不可用。')
        const data = join(this.options.root, 'data', id)
        await mkdir(data, {recursive: true})
        if (this.disposed || this.options.state().safeMode) return
        const directory = entry.slice(0, -main.length)
        const child = utilityProcess.fork(join(__dirname, 'plugin-worker.js'), [], {
            serviceName: manifest.name, cwd: directory, stdio: 'ignore'
        })
        const originals = new Map<string, Original>()
        const running = new Map<string, AbortController>()
        const connection = new PluginConnection({
            listen: receive => child.on('message', receive),
            postMessage: message => child.postMessage(message),
            close: () => child.removeAllListeners('message')
        }, async (method, args) => {
            if (this.workers.get(id)?.connection !== connection) throw new Error('后台已退出。')
            const [token, input] = args
            if (method === 'original' && typeof token === 'string') {
                const original = originals.get(token)
                if (!original) throw new Error('原始调用已结束。')
                return original(input)
            }
            if (method === 'progress' && typeof token === 'string' && running.has(token)) {
                progressTask(id, token, input as TaskProgress)
                this.options.publish({
                    target: id,
                    topic: 'host:tasks.progress',
                    value: {taskId: token, progress: input}
                })
                return {ok: true, data: undefined}
            }
            return this.options.request(id, method, args)
        }, () => undefined)
        const worker: Backend = {manifest, process: child, connection, originals, running}
        this.workers.set(id, worker)
        child.once('exit', () => {
            connection.close()
            if (this.workers.get(id) !== worker) return
            this.detach(worker)
            this.failures.set(id, manifest.name + ' 的后台意外退出。')
            for (const dependent of dependencyOrder(this.options.state().installed)) {
                if (!Object.keys(dependent.dependencies ?? {}).some(key => this.failures.has(key))) continue
                this.failures.set(dependent.id, dependent.name + ' 的依赖后台已退出。')
                const instance = this.workers.get(dependent.id)
                if (instance) void this.stop(instance)
            }
            this.options.changed()
        })
        const registration = await connection.request('start', [{
            manifest,
            entry,
            directory,
            data
        }], 15000) as Registration
        if (this.workers.get(id) !== worker) throw new Error('插件后台已停止。')
        for (const name of registration.overrides) {
            if (!canOverride(name) || this.overrides.has(name)) throw new Error('不可覆盖或已被覆盖的服务：' + name)
        }
        if (!registration.tasks.every(isTaskType)) throw new Error('任务类型无效。')
        worker.registration = registration
        for (const name of registration.overrides) this.overrides.set(name, worker)
        this.options.publish({target: id, topic: 'host:backend.ready', value: undefined})
    }

    private detach(worker: Backend) {
        const id = worker.manifest.id
        this.workers.delete(id)
        for (const [key, call] of this.calls) if (key.startsWith(id + ':')) call.abort()
        for (const [key, provider] of this.overrides) if (provider === worker) this.overrides.delete(key)
        worker.originals.clear()
        for (const task of worker.running.values()) task.abort()
        closePluginTasks(id, '插件后台已停止。')
        this.options.release(id)
    }

    private async stop(worker: Backend) {
        this.detach(worker)
        try {
            await worker.connection.request('stop', [], 2000)
        } catch {
        } finally {
            worker.connection.close()
            worker.process.kill()
        }
    }
}
