import type {RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {Result} from '../shared/accounts'
import {type LlmConnectionTest, type LlmProfiles, type LlmSettings, validateLlmSettings} from '../shared/llm'
import {LlmSettingsService} from './llm-settings'
import {fetchLlmModels, testLlmConnection} from './llm-connection'
import {secureStorage} from './secure-storage'

export function registerLlmHandlers(db: AppDatabase, register: RegisterBusinessHandler) {
    const service = new LlmSettingsService(db, secureStorage)
    register('llm:list-profiles', (): Result<LlmProfiles> => {
        try {
            return {ok: true, data: service.listProfiles()}
        } catch {
            return {ok: false, error: '无法读取 LLM 配置列表。'}
        }
    }, 'renderer')
    register('llm:activate-profile', (_event, id): Result<LlmSettings> => {
        try {
            return {ok: true, data: service.activateProfile(id)}
        } catch {
            return {ok: false, error: '无法启用配置，请刷新列表后重试。'}
        }
    }, 'renderer')
    register('llm:remove-profile', (_event, id): Result<void> => {
        try {
            service.removeProfile(id)
            return {ok: true, data: undefined}
        } catch {
            return {ok: false, error: '无法删除配置，请确认已启用其他配置。'}
        }
    }, 'renderer')
    register('llm:get', (_event): Result<LlmSettings> => {
        try {
            return {ok: true, data: service.get()}
        } catch {
            return {ok: false, error: '无法读取 LLM 设置。'}
        }
    })
    register('llm:save', async (event, input: unknown): Promise<Result<LlmSettings>> => {
        try {
            return {ok: true, data: await service.save(input)}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '无法保存 LLM 设置。'}
        } finally {
            if (input && typeof input === 'object' && 'apiKey' in input) input.apiKey = ''
        }
    })
    register('llm:set-enabled', (event, enabled: unknown): Result<LlmSettings> => {
        try {
            return {ok: true, data: service.setEnabled(enabled)}
        } catch {
            return {ok: false, error: '无法更新 LLM 启用状态。'}
        }
    })
    let testing = false
    register('llm:test', async (event, input: unknown): Promise<Result<LlmConnectionTest>> => {
        if (testing) return {ok: false, error: '连接测试正在进行，请等待完成。'}
        testing = true
        let connection: Awaited<ReturnType<LlmSettingsService['getDraftConnection']>> | undefined
        try {
            const checked = validateLlmSettings(input)
            if (!checked.ok) throw new Error(checked.error)
            connection = await service.getDraftConnection(input)
            const data = await testLlmConnection(connection, undefined, undefined, connection.signal, checked.data.connectionTestPrompt)
            connection.signal.throwIfAborted()
            return {ok: true, data}
        } catch (error) {
            if (connection?.signal.aborted) return {ok: false, error: 'LLM 配置已变更，请重新测试连接。'}
            return {ok: false, error: error instanceof Error ? error.message : '连接测试失败，请重试。'}
        } finally {
            testing = false
            if (connection) connection.apiKey = ''
            if (input && typeof input === 'object' && 'apiKey' in input) input.apiKey = ''
        }
    })
    let fetchingModels = false
    register('llm:models', async (event, input: unknown): Promise<Result<string[]>> => {
        if (fetchingModels) return {ok: false, error: '正在获取模型，请等待完成。'}
        fetchingModels = true
        let connection: Awaited<ReturnType<LlmSettingsService['getDraftConnection']>> | undefined
        try {
            connection = await service.getDraftConnection(input, false)
            const data = await fetchLlmModels(connection, undefined, undefined, connection.signal)
            connection.signal.throwIfAborted()
            return {ok: true, data}
        } catch (error) {
            if (connection?.signal.aborted) return {ok: false, error: 'LLM 配置已变更，请重新获取模型。'}
            return {ok: false, error: error instanceof Error ? error.message : '获取模型失败，请重试。'}
        } finally {
            fetchingModels = false
            if (connection) connection.apiKey = ''
            if (input && typeof input === 'object' && 'apiKey' in input) input.apiKey = ''
        }
    })
    return service
}
