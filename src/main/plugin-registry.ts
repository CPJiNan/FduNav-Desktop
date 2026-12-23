import {parseRelease, PluginUpdates} from './plugin-update'
import {rm} from 'node:fs/promises'
import {net} from 'electron'
import {awaitWithAbort} from './abortable'
import {
    githubProxies,
    type MarketEntry,
    type MarketState,
    type PluginDownloadProgress,
    type PluginReadme
} from '../shared/plugins'
import {repository} from './app-update'
import {downloadPluginArchive} from './plugin-download'
import {isPluginId} from './plugin-manifest'
import {repositoryReadme} from './plugin-readme'
import type {PluginStore} from './plugin-store'

export const defaultRegistryUrl = 'https://raw.githubusercontent.com/CPJiNan/FduNav-Desktop/main/plugins.json'

const cacheMs = 5 * 60 * 1000
const registryByteLimit = 2 * 1024 * 1024
const manifestByteLimit = 64 * 1024
const starCacheMs = 10 * 60 * 1000
const starFailureCacheMs = 2 * 60 * 1000
const githubRequestsPerHour = 60
const githubDownloadSources = [
    'https://github.com/',
    'https://release-assets.githubusercontent.com/',
    'https://objects.githubusercontent.com/'
]

type Request = (url: string, init?: RequestInit) => Promise<Response>

export function githubUrl(url: string, proxy: string) {
    return proxy === githubProxies[0] ? url : `${proxy}/${url}`
}

export function validateGithubDownload(url: URL, downloadUrl: string, proxy: string) {
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('插件下载地址无效。')
    if (url.href === downloadUrl) return
    if (!githubDownloadSources.some(source => url.href.startsWith(source) || url.href.startsWith(githubUrl(source, proxy)))) {
        throw new Error('插件包下载来源无效。')
    }
}

export async function testGithubProxy(proxy: string) {
    const url = githubUrl(`${repository}.git/info/refs?service=git-upload-pack`, proxy)
    const start = performance.now()
    const response = await net.fetch(url, {
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
    })
    const elapsed = Math.round(performance.now() - start)
    await response.body?.cancel().catch(() => undefined)
    if (!response.ok || !response.headers.get('content-type')?.startsWith('application/x-git-upload-pack-advertisement')) {
        throw new Error('无法连接 GitHub 仓库。')
    }
    return elapsed
}

async function readLimited(response: Response, limit: number, message: string): Promise<string> {
    const length = Number(response.headers.get('content-length') ?? 0)
    if (Number.isFinite(length) && length > limit) {
        await response.body?.cancel().catch(() => undefined)
        throw new Error(message)
    }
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
    } finally {
        reader.releaseLock()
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
    private listing: Promise<MarketState> | null = null
    private readonly starCache = new Map<string, { value: number | null, at: number }>()
    private readonly starRequests = new Map<string, Promise<number | null>>()
    private readonly updates = new PluginUpdates()
    private retryAt = 0
    private githubWindow = {start: 0, count: 0}

    constructor(private store: PluginStore,
                private options: { url?: string, request?: Request, proxy?: string } = {}) {
    }

    get proxy() {
        return this.options.proxy ?? githubProxies[0]
    }

    private get request(): Request {
        const request = this.options.request ?? ((url, init) => net.fetch(url, init))
        return (url, init) => request(githubUrl(url, this.proxy), {...init, credentials: 'omit'})
    }

    private get url() {
        return this.options.url ?? defaultRegistryUrl
    }

    async list(force = false): Promise<MarketState> {
        const url = this.url
        if (!url) return {configured: false, updatedAt: null, entries: [], warnings: []}
        if (this.listing) return this.listing
        if (!force && this.cache && this.cache.url === url && Date.now() - this.cache.at < cacheMs) return this.cache.state
        this.listing = this.fetchList(url).finally(() => {
            this.listing = null
        })
        return this.listing
    }

    async hasReadme(id: string): Promise<boolean> {
        return this.store.snapshot(false).installed.some(item => item.manifest.id === id && item.hasReadme)
    }

    async readme(id: string): Promise<PluginReadme | null> {
        return this.store.readme(id)
    }

    async installReadme(repo: string, signal: AbortSignal) {
        try {
            const markdown = await repositoryReadme(repo, this.request, signal)
            signal.throwIfAborted()
            return markdown ? {markdown, repo} : null
        } catch {
            signal.throwIfAborted()
            return null
        }
    }

    async stars(repo: string): Promise<number | null> {
        const target = parseRepo(repo)
        if (!target) return null
        const cached = this.starCache.get(target.url)
        if (cached && Date.now() - cached.at < (cached.value === null ? starFailureCacheMs : starCacheMs)) {
            return cached.value
        }
        const pending = this.starRequests.get(target.url)
        if (pending) return pending
        if (!this.allowGithubRequest()) {
            this.starCache.set(target.url, {value: null, at: Date.now()})
            return null
        }
        const request = this.fetchStars(target).then(value => {
            this.starCache.set(target.url, {value, at: Date.now()})
            return value
        }).finally(() => this.starRequests.delete(target.url))
        this.starRequests.set(target.url, request)
        return request
    }

    async checkUpdates(force: boolean) {
        const {entries} = await this.list(force)
        const items = this.store.snapshot(false).installed.map(({manifest: {id, version}}) => {
            const source = this.store.marketSource(id)
            const repo = entries.find(item => item.id === id && item.repo === source)?.repo
            return {id, version, repo}
        })
        return this.updates.check(items, force, url => this.latestRelease(url))
    }

    async update(id: string, version: string, signal: AbortSignal, progress: (value: PluginDownloadProgress) => void) {
        const {entries} = await awaitWithAbort(this.list(), signal)
        const target = entries.find(item => item.id === id)
        const current = this.store.snapshot(false).installed.find(item => item.manifest.id === id)?.manifest.version
        if (!target || !current || target.repo !== this.store.marketSource(id)) throw new Error('插件来源已变化，请重新检查。')
        const tag = this.updates.target(target.repo, current, version)
        const url = target.repo + '/releases/download/' + encodeURIComponent(tag) + '/package.zip'
        return this.download(target, url, signal, progress, {current, version})
    }

    async install(id: string, signal: AbortSignal, onProgress?: (progress: PluginDownloadProgress) => void): Promise<string> {
        signal.throwIfAborted()
        const state = await awaitWithAbort(this.list(), signal)
        signal.throwIfAborted()
        const target = state.entries.find(item => item.id === id)
        if (!target) throw new Error('市场里没有这个插件。')
        const repo = parseRepo(target.repo)
        if (!repo) throw new Error('插件仓库地址无效。')
        const rawUrl = 'https://raw.githubusercontent.com/' + repo.owner + '/' + repo.name + '/HEAD/plugin.json'
        const manifestResponse = await this.request(rawUrl, {
            headers: {accept: 'application/json'},
            signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)])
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
        return this.download(target, assetUrl, signal, onProgress)
    }

    private async latestRelease(url: string) {
        const repo = parseRepo(url)
        if (!repo || !this.allowGithubRequest()) throw new Error('GitHub 请求额度不足，请稍后重试。')
        const response = await this.request(`https://api.github.com/repos/${repo.owner}/${repo.name}/releases/latest`, {
            headers: {accept: 'application/vnd.github+json'},
            redirect: 'error',
            signal: AbortSignal.timeout(10_000)
        })
        if (response.status === 404) return null
        if (response.status === 403 || response.status === 429) {
            const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
            const wait = Number(response.headers.get('retry-after')) * 1000
            this.retryAt = Math.max(Date.now() + (wait || 60_000), reset || 0)
        }
        if (!response.ok) throw new Error(`GitHub 检查失败（HTTP ${response.status}）。`)
        return parseRelease(JSON.parse(await readLimited(response, registryByteLimit, '发布信息过大。')))
    }

    private async download(target: MarketEntry, assetUrl: string, signal: AbortSignal,
                           onProgress?: (progress: PluginDownloadProgress) => void, update?: {
            current: string;
            version: string
        }) {
        signal.throwIfAborted()
        const downloadUrl = githubUrl(assetUrl, this.proxy)
        const downloaded = await downloadPluginArchive({
            url: downloadUrl,
            source: 'market',
            signal,
            onProgress,
            validateFinalUrl: url => {
                if (update || downloadUrl !== assetUrl) validateGithubDownload(url, downloadUrl, this.proxy)
                else if (url.protocol !== 'https:') throw new Error('插件下载地址必须使用 HTTPS。')
            }
        })
        try {
            const readme = await this.installReadme(target.repo, signal)
            return await this.store.installArchive(downloaded.file, target.id, signal, readme && {
                ...readme,
                market: target
            }, {repo: target.repo, update})
        } finally {
            await rm(downloaded.directory, {recursive: true, force: true}).catch(() => undefined)
        }
    }

    private async fetchList(url: string): Promise<MarketState> {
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
        this.cache = {url, at: Date.now(), state}
        return state
    }

    private allowGithubRequest() {
        const now = Date.now()
        if (now - this.githubWindow.start >= 60 * 60 * 1000) this.githubWindow = {start: now, count: 0}
        if (now < this.retryAt || this.githubWindow.count >= githubRequestsPerHour) return false
        this.githubWindow.count++
        return true
    }

    private async fetchStars(repo: Repo): Promise<number | null> {
        try {
            const response = await this.request(`https://api.github.com/repos/${repo.owner}/${repo.name}`, {
                headers: {
                    accept: 'application/vnd.github+json',
                    'x-github-api-version': '2022-11-28'
                },
                signal: AbortSignal.timeout(10_000)
            })
            if (!response.ok) return null
            const data = await response.json() as { stargazers_count?: unknown }
            return typeof data.stargazers_count === 'number' && Number.isFinite(data.stargazers_count)
                ? Math.max(0, Math.trunc(data.stargazers_count)) : null
        } catch {
            return null
        }
    }
}
