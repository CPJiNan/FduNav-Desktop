import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {Result} from '../shared/accounts'
import {
    type MessagePreferences,
    validateMessagePreferences,
    validateRequiredMessagePreferences,
} from '../shared/message-preferences'

export function publishCliPreferences(event: BusinessContext, value: MessagePreferences) {
    if (event.source === 'cli' && event.window && !event.window.isDestroyed()) {
        event.window.webContents.send('preferences:messages-changed', value)
    }
}

export function registerMessagePreferenceHandlers(db: AppDatabase, register: RegisterBusinessHandler) {
    register('preferences:get-messages', (_event): Result<MessagePreferences> => {
        try {
            return {ok: true, data: db.getMessagePreferences()}
        } catch {
            return {ok: false, error: '无法读取消息偏好，请重试。'}
        }
    })
    register('preferences:set-messages', (event, input: unknown): Result<MessagePreferences> => {
        const result = db.getAccount() ? validateRequiredMessagePreferences(input) : validateMessagePreferences(input)
        if (!result.ok) return result
        try {
            const data = db.setMessagePreferences(result.data)
            publishCliPreferences(event, data)
            return {ok: true, data}
        } catch {
            return {ok: false, error: '无法保存消息偏好，请重试。'}
        }
    })
}
