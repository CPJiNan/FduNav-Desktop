import {BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents} from 'electron'
import type {Result} from '../shared/accounts'

export interface BusinessContext {
    source: 'renderer' | 'cli'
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

    const register: RegisterBusinessHandler = (channel, handler, scope = 'shared') => {
        ipcMain.handle(channel, (event, input) => {
            if (!trusted(event, channel, input)) return {ok: false, error: '请求来源无效或组件已锁定。'}
            return handler({
                source: 'renderer',
                sender: event.sender,
                window: BrowserWindow.fromWebContents(event.sender)
            }, input)
        })
        if (scope === 'shared') handlers.set(channel, handler)
    }

    return {
        register,
        registerCli: (channel: string, handler: () => Result<unknown>) => handlers.set(channel, handler),
        async call(command: string, input: unknown): Promise<Result<unknown>> {
            if (command === 'commands') {
                return {ok: true, data: [...handlers.keys()].sort().map(channel => channel.replace(':', ' '))}
            }
            const handler = handlers.get(command)
            if (!handler) return {ok: false, error: '未知命令。请运行 fdunav commands。'}
            try {
                return await handler({source: 'cli', window: getWindow()}, input)
            } catch {
                return {ok: false, error: '执行 FduNav 命令失败。'}
            }
        }
    }
}
