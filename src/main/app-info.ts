import type {RegisterBusinessHandler} from './business-handlers'
import {app, net, shell} from 'electron'
import type {Result} from '../shared/accounts'
import type {AppInfo} from '../shared/app-info'
import {type AppBuild, buildsPage, createUpdateChecker, repository} from './app-update'

declare const __FDUNAV_BUILD__: AppBuild

export function registerAppInfoHandlers(register: RegisterBusinessHandler) {
    const check = createUpdateChecker(__FDUNAV_BUILD__, process.platform, (url, options) => net.fetch(url, options))
    register('app:check-update', check, 'renderer')
    register('app:open-builds', async (): Promise<Result<void>> => {
        try {
            await shell.openExternal(buildsPage(process.platform))
            return {ok: true, data: undefined}
        } catch {
            return {ok: false, error: '无法打开官方构建页。'}
        }
    }, 'renderer')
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
