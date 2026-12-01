import type {RegisterBusinessHandler} from './business-handlers'
import {app, shell} from 'electron'
import type {Result} from '../shared/accounts'
import type {AppInfo} from '../shared/app-info'

const repository = 'https://github.com/CPJiNan/FduNav-Desktop'

export function registerAppInfoHandlers(register: RegisterBusinessHandler) {
    register('app:info', (_event): Result<AppInfo> => {
        return {ok: true, data: {version: app.getVersion(), repository}}
    })
    register('app:open-repository', async (_event): Promise<Result<void>> => {
        try {
            await shell.openExternal(repository)
            return {ok: true, data: undefined}
        } catch {
            return {ok: false, error: '无法打开 GitHub 仓库。'}
        }
    })
}
