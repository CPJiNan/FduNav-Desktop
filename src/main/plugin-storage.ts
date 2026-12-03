import {randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {isPluginId} from './plugin-manifest'

const storageByteLimit = 5 * 1024 * 1024
const keyLimit = 128
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

function isStorageKey(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= keyLimit &&
        !/[\u0000-\u001f]/.test(value) && value !== '__proto__' && value !== 'prototype' && value !== 'constructor'
}

function storageKey(value: unknown): string {
    if (!isStorageKey(value)) throw new Error('插件存储键无效。')
    return value
}

function storageValue(value: unknown): unknown {
    try {
        if (JSON.stringify(value) === undefined) throw new Error()
    } catch {
        throw new Error('插件存储值无效。')
    }
    return value
}

export class PluginStorage {
    private readonly cache = new Map<string, Record<string, unknown>>()
    private queue: Promise<unknown> = Promise.resolve()

    constructor(private readonly root: string) {
    }

    get(pluginId: string, key: string) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            return Object.hasOwn(storage, name) ? storage[name] : null
        })
    }

    set(pluginId: string, key: string, value: unknown) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            const next = this.copy(storage)
            next[name] = storageValue(value)
            await this.save(pluginId, next)
        })
    }

    delete(pluginId: string, key: string) {
        return this.change(async () => {
            this.id(pluginId)
            const name = storageKey(key)
            const storage = await this.load(pluginId)
            if (!Object.hasOwn(storage, name)) return
            const next = this.copy(storage)
            delete next[name]
            if (Object.keys(next).length) await this.save(pluginId, next)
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
            return Object.keys(await this.load(pluginId))
        })
    }

    private id(value: string) {
        if (!isPluginId(value)) throw new Error('插件 ID 无效。')
    }

    private copy(storage: Record<string, unknown>) {
        const next: Record<string, unknown> = Object.create(null)
        for (const [key, value] of Object.entries(storage)) next[key] = value
        return next
    }

    private async load(pluginId: string) {
        const cached = this.cache.get(pluginId)
        if (cached) return cached
        let raw: string
        try {
            raw = await readFile(this.path(pluginId), 'utf8')
        } catch (error) {
            if (!missing(error)) throw new Error('无法读取插件存储。', {cause: error})
            const empty: Record<string, unknown> = Object.create(null)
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
        const storage: Record<string, unknown> = Object.create(null)
        for (const [key, value] of Object.entries(parsed)) {
            if (isStorageKey(key)) storage[key] = value
        }
        this.cache.set(pluginId, storage)
        return storage
    }

    private async save(pluginId: string, storage: Record<string, unknown>) {
        let serialized: string
        try {
            serialized = JSON.stringify(storage)
        } catch {
            throw new Error('插件存储值无效。')
        }
        if (Buffer.byteLength(serialized) > storageByteLimit) throw new Error('插件存储空间不足。')
        await mkdir(this.root, {recursive: true})
        const file = this.path(pluginId)
        const temporary = `${file}.${randomUUID()}.tmp`
        try {
            await writeFile(temporary, serialized, {flag: 'wx', mode: 0o600})
            await rename(temporary, file)
            this.cache.set(pluginId, storage)
        } finally {
            await rm(temporary, {force: true}).catch(() => undefined)
        }
    }

    private async remove(pluginId: string) {
        await rm(this.path(pluginId), {force: true})
        this.cache.delete(pluginId)
    }

    private path(pluginId: string) {
        return join(this.root, `${pluginId}.json`)
    }

    private change<T>(action: () => Promise<T>): Promise<T> {
        const result = this.queue.then(action)
        this.queue = result.catch(() => undefined)
        return result
    }
}
