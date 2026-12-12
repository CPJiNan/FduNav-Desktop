import {isStorageKey} from './plugin-storage-key.ts'
import {readPluginData, removePluginData, writePluginData} from './plugin-data-file'
import {isPluginId} from './plugin-manifest'
import type {SecretStorage} from './llm-settings'

const valueByteLimit = 64 * 1024
const storageByteLimit = 512 * 1024
const missing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

function storageKey(value: unknown): string {
    if (!isStorageKey(value)) throw new Error('插件密钥名无效。')
    return value
}

export class PluginSecrets {
    private readonly cache = new Map<string, Map<string, string>>()
    private queue: Promise<unknown> = Promise.resolve()

    constructor(private readonly root: string, private readonly secrets: SecretStorage) {
    }

    get(pluginId: string, key: unknown) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            const encrypted = storage.get(name)
            if (!encrypted) return null
            if (!await this.secrets.available()) throw new Error('系统安全存储不可用。')
            return this.secrets.decrypt(Buffer.from(encrypted, 'base64'))
        })
    }

    set(pluginId: string, key: unknown, value: unknown) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            if (typeof value !== 'string' || Buffer.byteLength(value) > valueByteLimit) throw new Error('插件密钥值无效或过大。')
            if (!await this.secrets.available()) throw new Error('系统安全存储不可用。')
            const encrypted = Buffer.from(await this.secrets.encrypt(value)).toString('base64')
            const storage = await this.load(pluginId)
            const next = new Map(storage)
            next.set(name, encrypted)
            await this.save(pluginId, next)
        })
    }

    delete(pluginId: string, key: unknown) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            if (!storage.has(name)) return
            const next = new Map(storage)
            next.delete(name)
            if (next.size) await this.save(pluginId, next)
            else await this.remove(pluginId)
        })
    }

    clear(pluginId: string) {
        return this.change(async () => {
            this.id(pluginId)
            await this.remove(pluginId)
        })
    }

    keys(pluginId: string) {
        return this.change(async () => {
            this.id(pluginId)
            return [...(await this.load(pluginId)).keys()]
        })
    }

    private id(value: string) {
        if (!isPluginId(value)) throw new Error('插件 ID 无效。')
    }

    private async load(pluginId: string) {
        const cached = this.cache.get(pluginId)
        if (cached) return cached
        let raw: string
        try {
            raw = await readPluginData(this.root, pluginId, storageByteLimit)
        } catch (error) {
            if (!missing(error)) throw new Error('无法读取插件密钥。', {cause: error})
            const empty = new Map<string, string>()
            this.cache.set(pluginId, empty)
            return empty
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(raw)
        } catch {
            throw new Error('插件密钥文件损坏。')
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('插件密钥文件损坏。')
        const storage = new Map<string, string>()
        for (const [key, value] of Object.entries(parsed)) {
            if (isStorageKey(key) && typeof value === 'string') storage.set(key, value)
        }
        this.cache.set(pluginId, storage)
        return storage
    }

    private async save(pluginId: string, storage: Map<string, string>) {
        const serialized = JSON.stringify(Object.fromEntries(storage))
        if (Buffer.byteLength(serialized) > storageByteLimit) throw new Error('插件密钥空间不足。')
        await writePluginData(this.root, pluginId, serialized)
        this.cache.set(pluginId, storage)
    }

    private async remove(pluginId: string) {
        await removePluginData(this.root, pluginId)
        this.cache.delete(pluginId)
    }

    private change<T>(action: () => Promise<T>): Promise<T> {
        const result = this.queue.then(action)
        this.queue = result.catch(() => undefined)
        return result
    }
}
