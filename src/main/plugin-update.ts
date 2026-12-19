import type {PluginUpdateInfo} from '../shared/plugins'
import {pluginArchiveByteLimit} from './plugin-download'

function parseVersion(raw: string) {
    const parts = raw.replace(/^v/, '').split('+')
    const base = parts[0]
    const build = parts.at(1)
    if (parts.length > 2 || (build !== undefined && !build.split('.').every(validPart))) return null
    const [core, ...suffix] = base.split('-')
    const numbers = core.split('.')
    const pre = suffix.length ? suffix.join('-').split('.') : []
    if (numbers.length !== 3 || !numbers.every(n => /^(0|[1-9]\d*)$/.test(n))) return null
    if (!pre.every(part => validPart(part) && !/^0\d+$/.test(part))) return null
    return {numbers, pre}
}

function validPart(value: string) {
    return /^[a-zA-Z0-9-]+$/.test(value)
}

function comparePart(left: string, right: string) {
    const a = /^\d+$/.test(left)
    const b = /^\d+$/.test(right)
    if (a !== b) return a ? -1 : 1
    if (a && left.length !== right.length) return left.length - right.length
    return left < right ? -1 : 1
}

function compareList(left: string[], right: string[]) {
    for (const [index, part] of left.entries()) {
        const other = right.at(index)
        if (other === undefined) return 1
        if (part !== other) return comparePart(part, other)
    }
    return left.length - right.length
}

export function compareVersions(current: string, latest: string): PluginUpdateInfo['status'] {
    const a = parseVersion(current)
    const b = parseVersion(latest)
    if (!a || !b) return 'unknown'
    const order = compareList(a.numbers, b.numbers) ||
        Number(!a.pre.length) - Number(!b.pre.length) || compareList(a.pre, b.pre)
    if (!order) return 'latest'
    return order < 0 ? 'available' : 'ahead'
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function parseRelease(data: unknown) {
    if (!isRecord(data) || data.draft !== false || data.prerelease !== false ||
        typeof data.tag_name !== 'string' || !data.tag_name || data.tag_name.length > 80 ||
        !Array.isArray(data.assets)) return null
    const assets: unknown[] = data.assets
    const asset = assets.find(item => isRecord(item) && item.name === 'package.zip')
    if (!isRecord(asset) || asset.state !== 'uploaded' || typeof asset.size !== 'number' ||
        asset.size <= 0 || asset.size > pluginArchiveByteLimit) return null
    return {
        tag: data.tag_name,
        version: data.tag_name.replace(/^v/, ''),
        changelog: typeof data.body === 'string' ? data.body.slice(0, 8000) : undefined,
        publishedAt: typeof data.published_at === 'string' ? data.published_at.slice(0, 40) : undefined
    }
}

type Release = ReturnType<typeof parseRelease>
type ReleaseLoader = (repo: string) => Promise<Release>
type Cached = { release: Release; error?: string; checked: number; expires: number }

export class PluginUpdates {
    private readonly cache = new Map<string, Cached>()
    private readonly pending = new Map<string, Promise<Cached>>()
    private checking?: Promise<PluginUpdateInfo[]>

    check(items: { id: string; version: string; repo?: string }[], force: boolean, loadRelease: ReleaseLoader) {
        this.checking ??= this.collect(items, force, loadRelease).finally(() => {
            this.checking = undefined
        })
        return this.checking
    }

    target(repo: string, current: string, version: string) {
        const saved = this.cache.get(repo)
        if (!saved?.release || saved.expires <= Date.now() || saved.release.version !== version ||
            compareVersions(current, saved.release.tag) !== 'available') throw new Error('更新信息无效或已过期，请重新检查。')
        return saved.release.tag
    }

    private async collect(items: {
        id: string;
        version: string;
        repo?: string
    }[], force: boolean, loadRelease: ReleaseLoader) {
        const result: PluginUpdateInfo[] = []
        const queue = items.values()
        const worker = async () => {
            for (const {id, version: currentVersion, repo} of queue) {
                const base = {id, currentVersion}
                if (!repo) {
                    result.push({...base, status: 'unmanaged'})
                    continue
                }
                const {release, error} = await this.lookup(repo, force, loadRelease)
                if (!release) {
                    result.push({...base, status: error ? 'error' : 'unavailable', error})
                    continue
                }
                result.push({
                    ...base, status: compareVersions(currentVersion, release.tag),
                    latestVersion: release.version, releaseUrl: `${repo}/releases/latest`,
                    changelog: release.changelog, publishedAt: release.publishedAt
                })
            }
        }
        await Promise.all([worker(), worker()])
        return result
    }

    private lookup(repo: string, force: boolean, loadRelease: ReleaseLoader) {
        const pending = this.pending.get(repo)
        if (pending) return pending
        const request = this.readRelease(repo, force, loadRelease).finally(() => {
            this.pending.delete(repo)
        })
        this.pending.set(repo, request)
        return request
    }

    private async readRelease(repo: string, force: boolean, loadRelease: ReleaseLoader) {
        const saved = this.cache.get(repo)
        const checked = Date.now()
        if (saved && checked < (force ? saved.checked + 60_000 : saved.expires)) return saved
        let entry: Cached
        try {
            const release = await loadRelease(repo)
            entry = {release, checked, expires: checked + (release ? 6 : 1) * 3600_000}
        } catch (cause) {
            const error = cause instanceof Error ? cause.message : '检查更新失败。'
            entry = {release: null, error, checked, expires: checked + 300_000}
        }
        this.cache.set(repo, entry)
        return entry
    }
}
