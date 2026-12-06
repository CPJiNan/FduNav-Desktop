import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import {app} from 'electron'
import type {AppDatabase} from './database'
import type {Result} from '../shared/accounts'
import {type GeneralSettings, isCloseAction, normalizeSidebarItems, sidebarItemIds} from '../shared/general-settings'

export function registerGeneralSettingsHandlers(db: AppDatabase, register: RegisterBusinessHandler) {
    const launchAtLoginAvailable = app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')
    const loginOptions = {path: process.execPath, args: [] as string[]}

    function get(): GeneralSettings {
        const login = launchAtLoginAvailable ? app.getLoginItemSettings(loginOptions) : null
        return {
            launchAtLogin: !!login?.openAtLogin && (process.platform !== 'win32' || login.executableWillLaunchAtLogin),
            launchAtLoginAvailable,
            closeAction: db.getCloseAction(),
            sidebar: db.getSidebarItems(),
        }
    }

    function handle(channel: string, action: (input: unknown, event: BusinessContext) => GeneralSettings) {
        register(channel, (event, input): Result<GeneralSettings> => {
            try {
                return {ok: true, data: action(input, event)}
            } catch (error) {
                return {ok: false, error: error instanceof Error ? error.message : '无法保存通用设置，请重试。'}
            }
        })
    }

    handle('settings:get-general', get)
    handle('settings:set-launch-at-login', input => {
        if (typeof input !== 'boolean') throw new Error('开机启动设置无效。')
        if (!launchAtLoginAvailable) throw new Error('请在支持开机启动的系统中使用 FduNav 安装版设置此选项。')
        app.setLoginItemSettings({...loginOptions, openAtLogin: input, enabled: input, name: 'FduNav'})
        const settings = get()
        if (settings.launchAtLogin !== input) throw new Error('开机启动设置未生效，请检查系统的启动应用设置。')
        return settings
    })
    handle('settings:set-close-action', input => {
        if (!isCloseAction(input)) throw new Error('关闭方式无效。')
        db.setCloseAction(input)
        return get()
    })
    handle('settings:set-sidebar', (input, event) => {
        if (!Array.isArray(input) || input.length > sidebarItemIds.length) throw new Error('侧边栏图标设置无效。')
        const items = normalizeSidebarItems(input)
        if (input.some((item, index) => {
            const normalized = items.at(index)
            return !normalized || item?.id !== normalized.id || item.enabled !== normalized.enabled
        })) {
            throw new Error('侧边栏图标设置无效。')
        }
        db.setSidebarItems(items)
        if (event.source === 'cli' && event.window && !event.window.isDestroyed()) {
            event.window.webContents.send('settings:sidebar-changed', items)
        }
        return get()
    })
}
