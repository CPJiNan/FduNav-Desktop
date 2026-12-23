import {isDeepStrictEqual} from 'node:util'
import type {AppDatabase, SavedLlmSettings} from './database'
import {type Connection, testLlmConnection} from './llm-connection.ts'
import {defaultLlmResponseLimitMiB, emptyLlmSettings, type LlmProfiles, type LlmSettings, validLlmProfileId, validateLlmSettings} from '../shared/llm.ts'

export interface SecretStorage {
    available(): Promise<boolean>

    encrypt(value: string): Promise<Uint8Array>

    decrypt(value: Uint8Array): Promise<string>
}

export class LlmSettingsService {
    private db: AppDatabase
    private secrets: SecretStorage
    private requests = new AbortController()
    private readonly draftRequests = new Map<string, AbortController>()
    private saving = false

    constructor(db: AppDatabase, secrets: SecretStorage) {
        this.db = db
        this.secrets = secrets
    }

    get(): LlmSettings {
        const saved = this.db.getLlmSettings()
        return {
            ...(saved ? {
                baseUrl: saved.baseUrl,
                model: saved.model,
                responseLimitMiB: saved.responseLimitMiB,
                summaryPrompt: saved.summaryPrompt,
                chatPrompt: saved.chatPrompt,
                dailyExtractPrompt: saved.dailyExtractPrompt,
                dailyGenerationPrompt: saved.dailyGenerationPrompt,
                dailyInstructions: saved.dailyInstructions,
                connectionTestPrompt: saved.connectionTestPrompt,
                toolDescriptions: saved.toolDescriptions,
                hasApiKey: !!saved.encryptedApiKey?.length
            } : emptyLlmSettings()),
            enabled: this.db.getLlmEnabled()
        }
    }

    listProfiles(): LlmProfiles {
        return this.db.listLlmProfiles()
    }

    private checkTarget(id: unknown): string {
        if (this.saving) throw new Error('正在保存配置，请稍后再试。')
        if (!validLlmProfileId(id)) throw new Error('配置标识无效。')
        return id
    }

    activateProfile(input: unknown): LlmSettings {
        const id = this.checkTarget(input)
        const previous = this.db.activeLlmProfileId()
        if (id !== previous) {
            this.db.activateLlmProfile(id)
            if (previous !== null) this.invalidateDraft(previous)
            this.invalidateRequests()
        }
        return this.get()
    }

    removeProfile(input: unknown): void {
        const id = this.checkTarget(input)
        this.db.removeLlmProfile(id)
        this.invalidateDraft(id)
    }

    private invalidateDraft(id: string) {
        const controller = this.draftRequests.get(id)
        this.draftRequests.delete(id)
        controller?.abort('settings_changed')
    }

    private draftSignal(id: string): AbortSignal {
        const existing = this.draftRequests.get(id)
        if (existing) return existing.signal
        const controller = new AbortController()
        this.draftRequests.set(id, controller)
        return controller.signal
    }

    private invalidateRequests() {
        this.requests.abort('settings_changed')
        if (this.db.getLlmEnabled()) this.requests = new AbortController()
    }

    ownsHelperLlm(pluginId: string) {
        return this.db.helperLlmOwner() === pluginId
    }

    releaseHelperLlm(pluginId: string) {
        if (!this.ownsHelperLlm(pluginId)) return
        this.db.releaseHelperLlm(pluginId)
        this.invalidateRequests()
    }

    prepareHelperLlm(pluginId: string, label: string) {
        const original = this.get()
        const active = this.db.activeLlmProfileId()
        const owner = this.db.helperLlmOwner()
        const unchanged = () => !this.saving && active === this.db.activeLlmProfileId() &&
            this.db.helperLlmOwner() === owner && isDeepStrictEqual(original, this.get())
        return async (baseUrl: string, model: string, current: () => boolean) => {
            if (owner && owner !== pluginId) throw new Error('已有其他插件接管全局 LLM。')
            if (!unchanged() || !current()) throw new Error('当前配置已变化，请重新启动连接。')
            const responseLimitMiB = original.responseLimitMiB
            const timeout = AbortSignal.timeout(80000)
            await testLlmConnection({baseUrl, model, responseLimitMiB, apiKey: ''}, undefined, 75000, timeout)
            timeout.throwIfAborted()
            if (!current() || !unchanged()) throw new Error('连接或配置已变化，未切换全局 LLM。')
            this.db.useHelperLlm(pluginId, label, {...original, baseUrl, model, encryptedApiKey: null})
            this.invalidateRequests()
        }
    }

    setEnabled(enabled: unknown): LlmSettings {
        if (typeof enabled !== 'boolean') throw new Error('LLM 启用状态无效。')
        this.db.setLlmEnabled(enabled)
        if (!enabled) {
            this.requests.abort('settings_changed')
            for (const id of this.draftRequests.keys()) this.invalidateDraft(id)
        } else if (this.requests.signal.aborted) this.requests = new AbortController()
        return this.get()
    }

    getRequestSignal(): AbortSignal {
        this.assertEnabled()
        return this.requests.signal
    }

    async save(input: unknown): Promise<LlmSettings> {
        if (this.saving) throw new Error('正在保存 LLM 设置，请等待完成。')
        this.saving = true
        try {
            return await this.saveSettings(input)
        } finally {
            this.saving = false
        }
    }


    async getConnection(): Promise<Connection> {
        const signal = this.getRequestSignal()
        const saved = this.db.getLlmSettings()
        if (!saved) throw new Error('请先配置 LLM。')
        return this.openConnection(saved, signal)
    }

    private async openConnection(saved: SavedLlmSettings, signal: AbortSignal) {
        let apiKey = ''
        if (saved.encryptedApiKey?.length) {
            if (!await this.storageAvailable()) throw new Error('系统安全存储不可用。')
            this.checkSignal(signal)
            try {
                apiKey = await this.secrets.decrypt(saved.encryptedApiKey)
            } catch {
                throw new Error('无法解密 API Key，请在 LLM 设置中重新保存。')
            }
        }
        this.checkSignal(signal)
        return {baseUrl: saved.baseUrl, model: saved.model, apiKey, responseLimitMiB: saved.responseLimitMiB}
    }

    private checkSignal(signal: AbortSignal) {
        if (signal.aborted) throw new Error('LLM 配置已变更，请重新发起请求。')
    }

    async getDraftConnection(input: unknown, requireModel = true): Promise<Connection & {signal: AbortSignal}> {
        this.assertEnabled()
        const result = validateLlmSettings(input, requireModel)
        if (!result.ok) throw new Error(result.error)
        const {baseUrl, model, apiKey, clearApiKey, profileId} = result.data
        const saved = this.db.getLlmSettings(profileId)
        const signal = profileId === undefined || profileId === null ? this.requests.signal : this.draftSignal(profileId)
        const responseLimitMiB = result.data.responseLimitMiB ?? saved?.responseLimitMiB ?? defaultLlmResponseLimitMiB
        if (apiKey || clearApiKey || !saved?.encryptedApiKey?.length) {
            return {baseUrl, model, apiKey: clearApiKey ? '' : apiKey, responseLimitMiB, signal}
        }
        if (new URL(saved.baseUrl).origin !== new URL(baseUrl).origin) {
            throw new Error('更换接口站点时，请重新输入 API Key 或勾选清除已保存的密钥。')
        }
        const connection = await this.openConnection(saved, signal)
        this.checkSignal(signal)
        return {baseUrl, model, apiKey: connection.apiKey, responseLimitMiB, signal}
    }

    private assertEnabled() {
        if (!this.db.getLlmEnabled()) throw new Error('LLM 已禁用，请先启用。')
    }

    private async storageAvailable(): Promise<boolean> {
        try {
            return await this.secrets.available()
        } catch {
            return false
        }
    }

    private async saveSettings(input: unknown): Promise<LlmSettings> {
        const result = validateLlmSettings(input)
        if (!result.ok) throw new Error(result.error)
        const value = result.data
        const current = this.db.getLlmSettings()
        const id = value.profileId === undefined ? this.db.activeLlmProfileId() : value.profileId
        const saved = this.db.getLlmSettings(id)
        const name = value.profileName ?? this.listProfiles().profiles.find(profile => profile.id === id)?.name ?? '默认配置'
        if (!name) throw new Error('请输入配置名称。')
        if (saved?.encryptedApiKey?.length && new URL(saved.baseUrl).origin !== new URL(value.baseUrl).origin &&
            !value.apiKey && !value.clearApiKey) {
            throw new Error('更换接口站点时，请重新输入 API Key 或勾选清除已保存的密钥。')
        }
        let encryptedApiKey = value.clearApiKey ? null : saved?.encryptedApiKey ?? null
        if (value.apiKey) {
            if (!await this.storageAvailable()) throw new Error('系统安全存储不可用，无法保存 API Key。')
            try {
                encryptedApiKey = await this.secrets.encrypt(value.apiKey)
            } catch {
                throw new Error('API Key 加密失败，设置未保存。')
            }
        }
        this.db.saveLlmSettings({
            baseUrl: value.baseUrl,
            model: value.model,
            encryptedApiKey,
            summaryPrompt: value.summaryPrompt,
            responseLimitMiB: value.responseLimitMiB ?? saved?.responseLimitMiB ?? defaultLlmResponseLimitMiB,
            chatPrompt: value.chatPrompt,
            dailyExtractPrompt: value.dailyExtractPrompt,
            dailyGenerationPrompt: value.dailyGenerationPrompt,
            dailyInstructions: value.dailyInstructions,
            connectionTestPrompt: value.connectionTestPrompt,
            toolDescriptions: value.toolDescriptions,
        }, id, name)
        if (id !== null) this.invalidateDraft(id)
        if (!isDeepStrictEqual(current, this.db.getLlmSettings())) this.invalidateRequests()
        return this.get()
    }
}
