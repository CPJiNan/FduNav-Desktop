import {mkdtemp, open, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {MarketEntry, MarketState} from '../shared/plugins'
import {isPluginId} from './plugin-manifest'
import type {PluginStore} from './plugin-store'

export const defaultRegistryUrl = 'https://raw.githubusercontent.com/Avenirlogos/FduNav-Desktop/main/plugins.json'

const cacheMs = 5 * 60 * 1000
const registryByteLimit = 2 * 1024 * 1024
const manifestByteLimit = 64 * 1024
const downloadByteLimit = 256 * 1024 * 1024

async function readLimited(response: Response, limit: number, message: string): Promise<string> {
    const length = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(length) && length > limit) throw new Error(message)
    if (!response.body) throw new Error(message)
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
        for (; ;) {
            const {done, value} = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > limit) throw new Error(message)
            chunks.push(value)
        }
    } catch (error) {
        await reader.cancel().catch(() => undefined)
        throw error
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return new TextDecoder().decode(bytes)
}

interface Repo {
    owner: string
    name: string
    url: string
}

function parseRepo(value: unknown): Repo | null {
    if (typeof value !== 'string' || value.length > 300) return null
    let url: URL
    try {
        url = new URL(value.trim())
    } catch {
        return null
    }
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.search || url.hash || url.username || url.password) return null
    const path = url.pathname.replace(/\/+$/, '').replace(/\.git$/, '')
    const parts = path.split('/').filter(Boolean)
    if (parts.length !== 2) return null
    const owner = parts[0]
    const name = parts[1]
    if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(name)) return null
    return {owner, name, url: 'https://github.com/' + owner + '/' + name}
}

function parseEntry(value: unknown): MarketEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const raw = value as Record<string, unknown>
    if (typeof raw.id !== 'string' || !isPluginId(raw.id)) return null
    if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 80) return null
    if (typeof raw.description !== 'string' || !raw.description.trim() || raw.description.length > 280) return null
    const repo = parseRepo(raw.repo)
    if (!repo) return null
    return {id: raw.id, name: raw.name, description: raw.description, repo: repo.url, author: repo.owner}
}

export class PluginRegistry {
    private cache: { url: string, at: number, state: MarketState } | null = null
    private controller: AbortController | null = null

    constructor(private store: PluginStore,
                private options: { url?: string, request?: typeof fetch } = {}) {
    }

    private get request() {
        return this.options.request ?? fetch
    }

    private get url() {
        return this.options.url ?? defaultRegistryUrl
    }

    async list(force = false): Promise<MarketState> {
        const url = this.url
        if (!url) return {configured: false, updatedAt: null, entries: [], warnings: []}
        const now = Date.now()
        if (!force && this.cache && this.cache.url === url && now - this.cache.at < cacheMs) return this.cache.state
        const response = await this.request(url, {
            headers: {accept: 'application/json'},
            signal: AbortSignal.timeout(20_000)
        })
        if (!response.ok) throw new Error('无法连接插件市场（HTTP ' + response.status + '）。')
        const text = await readLimited(response, registryByteLimit, '插件市场列表过大。')
        let payload: unknown
        try {
            payload = JSON.parse(text)
        } catch {
            throw new Error('插件市场列表不是有效 JSON。')
        }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('插件市场列表格式无效。')
        const data = payload as Record<string, unknown>
        if (data.schema !== 1 || !Array.isArray(data.plugins)) throw new Error('插件市场列表格式无效。')
        if (data.plugins.length > 500) throw new Error('插件市场条目过多。')
        const entries = new Map<string, MarketEntry>()
        const warnings: string[] = []
        for (const item of data.plugins) {
            const entry = parseEntry(item)
            if (!entry) {
                warnings.push('有一条记录格式无效，已跳过。')
                continue
            }
            if (entries.has(entry.id)) {
                warnings.push('重复的插件 id：' + entry.id)
                continue
            }
            entries.set(entry.id, entry)
        }
        const state: MarketState = {
            configured: true,
            updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
            entries: [...entries.values()].sort((left, right) => left.id.localeCompare(right.id)),
            warnings,
        }
        this.cache = {url, at: now, state}
        return state
    }

    cancel() {
        this.controller?.abort()
    }

    async install(id: string): Promise<ReturnType<PluginStore['snapshot']>> {
        const state = await this.list()
        const target = state.entries.find(item => item.id === id)
        if (!target) throw new Error('市场里没有这个插件。')
        const repo = parseRepo(target.repo)
        if (!repo) throw new Error('插件仓库地址无效。')
        const rawUrl = 'https://raw.githubusercontent.com/' + repo.owner + '/' + repo.name + '/HEAD/plugin.json'
        const manifestResponse = await this.request(rawUrl, {
            headers: {accept: 'application/json'},
            signal: AbortSignal.timeout(20_000)
        })
        if (!manifestResponse.ok) throw new Error('无法读取插件仓库的 plugin.json（HTTP ' + manifestResponse.status + '）。')
        const manifestText = await readLimited(manifestResponse, manifestByteLimit, '插件仓库 plugin.json 过大。')
        let manifest: unknown
        try {
            manifest = JSON.parse(manifestText)
        } catch {
            throw new Error('插件仓库的 plugin.json 不是有效 JSON。')
        }
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
            (manifest as Record<string, unknown>).id !== target.id) {
            throw new Error('插件仓库 plugin.json 的 id 与市场记录不一致。')
        }
        const assetUrl = 'https://github.com/' + repo.owner + '/' + repo.name + '/releases/latest/download/package.zip'
        const controller = new AbortController()
        this.controller = controller
        const timeout = AbortSignal.timeout(120_000)
        let file = ''
        let directory = ''
        try {
            const response = await fetch(assetUrl, {
                redirect: 'follow',
                signal: AbortSignal.any([controller.signal, timeout])
            })
            if (!response.ok) throw new Error('下载插件失败（HTTP ' + response.status + '）。')
            if (!response.body) throw new Error('下载插件失败。')
            directory = await mkdtemp(join(tmpdir(), 'fdunav-market-'))
            file = join(directory, 'package.zip')
            const handle = await open(file, 'w')
            try {
                const reader = response.body.getReader()
                let total = 0
                for (; ;) {
                    const {done, value} = await reader.read()
                    if (done) break
                    total += value.byteLength
                    if (total > downloadByteLimit) throw new Error('插件包不能超过 256 MiB。')
                    await handle.write(value)
                }
            } finally {
                await handle.close()
            }
            if (controller.signal.aborted) throw new Error('安装已取消。')
            await this.store.installArchive(file, target.id)
            return this.store.snapshot(false)
        } catch (error) {
            if (controller.signal.aborted) throw new Error('安装已取消。')
            throw error
        } finally {
            if (this.controller === controller) this.controller = null
            if (directory) await rm(directory, {recursive: true, force: true}).catch(() => undefined)
        }
    }
}
