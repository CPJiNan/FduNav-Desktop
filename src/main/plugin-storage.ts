import {isStorageKey} from './plugin-storage-key.ts'
import {readPluginData, removePluginData, writePluginData} from './plugin-data-file'
import {isPluginId} from './plugin-manifest'

const storageByteLimit = 5 * 1024 * 1024
const missing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

function storageKey(value: unknown): string {
    if (!isStorageKey(value)) throw new Error('插件存储键无效。')
    return value
}

function storageValue(value: unknown): unknown {
    try {
        return JSON.parse(JSON.stringify(value))
    } catch {
        throw new Error('插件存储值无效。')
    }
}

export class PluginStorage {
    private readonly cache = new Map<string, Map<string, unknown>>()
    private queue: Promise<unknown> = Promise.resolve()

    constructor(private readonly root: string) {
    }

    get(pluginId: string, key: string) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            return storage.get(name) ?? null
        })
    }

    set(pluginId: string, key: string, value: unknown) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            const next = new Map(storage)
            next.set(name, storageValue(value))
            await this.save(pluginId, next)
        })
    }

    delete(pluginId: string, key: string) {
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
            if (!missing(error)) throw new Error('无法读取插件存储。', {cause: error})
            const empty = new Map<string, unknown>()
            this.cache.set(pluginId, empty)
            return empty
        }
        let parsed: unknown
        try {
            parsed = JSON.parse(raw)
        } catch {
            throw new Error('插件存储文件损坏。')
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('插件存储文件损坏。')
        const storage = new Map<string, unknown>()
        for (const [key, value] of Object.entries(parsed)) {
            if (isStorageKey(key)) storage.set(key, value)
        }
        this.cache.set(pluginId, storage)
        return storage
    }

    private async save(pluginId: string, storage: Map<string, unknown>) {
        let serialized: string
        try {
            serialized = JSON.stringify(Object.fromEntries(storage))
        } catch {
            throw new Error('插件存储值无效。')
        }
        if (Buffer.byteLength(serialized) > storageByteLimit) throw new Error('插件存储空间不足。')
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
