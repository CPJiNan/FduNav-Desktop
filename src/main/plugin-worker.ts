import {AsyncLocalStorage} from 'node:async_hooks'
import {pathToFileURL} from 'node:url'
import type {PluginManifest} from '../shared/plugins'
import type {Activate, BackendContext, TaskHandler} from '../plugin-sdk/backend'
import {activateLegacy} from '../plugin-sdk/legacy-api'
import {createContext, Events} from '../plugin-sdk/context'
import {PluginConnection} from '../plugin-sdk/connection'
import {operations, type OverrideInput} from '../shared/host'
import type {Result} from '../shared/accounts'

type Handler = (...args: unknown[]) => Promise<Result<unknown>>
const overriding = new AsyncLocalStorage<string>()
const methods = new Map<string, Handler>()
const overrides = new Map<string, (input: unknown, next: (input?: unknown) => Promise<unknown>) => Promise<unknown>>()
const tasks = new Map<string, TaskHandler>()
const controller = new AbortController()
const events = new Events()
let dispose: Awaited<ReturnType<Activate>>
let daily: ((username: string) => Promise<Result<string | null>>) | undefined
let active = false

function register<T>(map: Map<string, T>, name: string, handler: T) {
    if (active || !/^[a-zA-Z][\w.-]*$/.test(name) || typeof handler !== 'function' || map.has(name) || name === 'then') {
        throw new Error('后台注册项无效或重复。')
    }
    map.set(name, handler)
}

const parent = process.parentPort
const connection = new PluginConnection({
    listen: receive => parent.on('message', event => receive(event.data)),
    postMessage: value => parent.postMessage(value),
    close: () => events.clear()
}, async (method, [name, input, token], signal) => {
    if (method === 'start') {
        const {manifest, entry, directory, data} = name as {
            manifest: PluginManifest;
            entry: string;
            directory: string;
            data: string
        }
        const module = manifest.apiVersion === 1 ? {activate: activateLegacy} : await import(pathToFileURL(entry).href)
        const activate: Activate = module.activate ?? module.default?.activate ?? module.default
        if (typeof activate !== 'function') throw new Error('插件后台缺少 activate。')
        const ctx = createContext(manifest, {
            async request(method, args) {
                if (method === 'host' && typeof args[0] === 'string' && overriding.getStore() === operations.get(args[0])) {
                    return {ok: false, error: '请通过 next 调用原始实现。'}
                }
                return connection.request(method, args)
            }
        }, events)
        const backend: BackendContext = {
            ...ctx,
            plugin: {...ctx.plugin, signal: controller.signal, directory},
            storage: {...ctx.storage, directory: data},
            services: {
                ...ctx.services,
                expose(api) {
                    for (const [key, value] of Object.entries(api)) register(methods, key, value as Handler)
                },
                override(key, handler) {
                    register(overrides, key, (input, next) => handler(input as OverrideInput<typeof key>, next as Parameters<typeof handler>[1]))
                },
                provideDailyReport(handler) {
                    if (active || daily || typeof handler !== 'function') throw new Error('日报来源注册无效。')
                    daily = handler
                }
            },
            tasks: {...ctx.tasks, register: (key, handler) => register(tasks, key, handler)}
        }
        dispose = await activate(backend)
        active = true
        return {overrides: [...overrides.keys()], tasks: [...tasks.keys()], daily: !!daily}
    }
    if (method === 'stop') {
        controller.abort()
        events.clear()
        if (typeof dispose === 'function') await dispose()
        return
    }
    if (typeof name !== 'string' || !active) throw new Error('插件后台未就绪。')
    if (method === 'call' && Array.isArray(input)) {
        const handler = methods.get(name)
        if (handler) return handler(...input, {signal})
    }
    if (method === 'override') {
        const handler = overrides.get(name)
        if (handler) return overriding.run(name, () =>
            handler(input, (value = input) => connection.request('original', [token, value])))
    }
    if (method === 'daily' && daily) return daily(name)
    if (method === 'task' && typeof token === 'string') {
        const handler = tasks.get(name)
        if (handler) return handler(input, {
            taskId: token,
            signal,
            progress: value => connection.request('progress', [token, value]) as Promise<Result<void>>
        })
    }
    throw new Error('插件未提供请求的服务。')
}, (topic, value) => events.receive(topic, value))
