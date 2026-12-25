import {BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents} from 'electron'
import {operations} from '../shared/host'
import type {PluginRuntime} from './plugin-runtime'
import type {Result} from '../shared/accounts'

export interface BusinessContext {
    source: 'renderer' | 'cli' | 'plugin'
    pluginId?: string
    sender?: WebContents
    window: BrowserWindow | null
}

export function reloadCliWindow({source, window}: BusinessContext) {
    if (source === 'cli' && window && !window.isDestroyed()) window.webContents.reload()
}

export type RegisterBusinessHandler = <T>(channel: string,
                                          handler: (context: BusinessContext, input: unknown) => Result<T> | Promise<Result<T>>,
                                          scope?: 'renderer' | 'shared') => void

export function createBusinessHandlers(trusted: (event: IpcMainInvokeEvent, channel: string, input: unknown) => boolean,
                                       getWindow: () => BrowserWindow | null) {
    const handlers = new Map<string, (context: BusinessContext, input: unknown) => Result<unknown> | Promise<Result<unknown>>>()

    const registered = new Map(handlers)
    let runtime: PluginRuntime | undefined

    async function dispatch(channel: string, context: BusinessContext, input: unknown): Promise<Result<unknown>> {
        const handler = registered.get(channel)
        if (!handler) return {ok: false, error: '接口不存在。'}
        const original = async (value: unknown) => handler(context, value)
        const name = operations.get(channel)
        return name && runtime ? runtime.dispatch(name, input, original) : original(input)
    }

    const register: RegisterBusinessHandler = (channel, handler, scope = 'shared') => {
        registered.set(channel, handler)
        ipcMain.handle(channel, (event, input) => {
            if (!trusted(event, channel, input)) return {ok: false, error: '请求来源无效或组件已锁定。'}
            return dispatch(channel, {
                source: 'renderer',
                sender: event.sender,
                window: BrowserWindow.fromWebContents(event.sender)
            }, input)
        })
        if (scope === 'shared') handlers.set(channel, handler)
    }

    return {
        register,
        dispatch,
        setRuntime(value: PluginRuntime) {
            runtime = value
        },
        registerCli: (channel: string, handler: () => Result<unknown>) => handlers.set(channel, handler),
        async call(command: string, input: unknown): Promise<Result<unknown>> {
            if (command === 'commands') {
                return {ok: true, data: [...handlers.keys()].sort().map(channel => channel.replace(':', ' '))}
            }
            const handler = handlers.get(command)
            if (!handler) return {ok: false, error: '未知命令。请运行 fdunav commands。'}
            try {
                const context = {source: 'cli' as const, window: getWindow()}
                return registered.has(command) ? await dispatch(command, context, input) : await handler(context, input)
            } catch {
                return {ok: false, error: '执行 FduNav 命令失败。'}
            }
        }
    }
}
