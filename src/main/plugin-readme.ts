import {lstat, readFile} from 'node:fs/promises'
import {pluginArchiveByteLimit} from './plugin-download'

export type ReadmeRequest = (url: string, init: RequestInit) => Promise<Response>

export function repositoryForArchive(url: URL): string | undefined {
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    const parts = url.pathname.split('/').filter(Boolean)
    if (url.hostname === 'github.com') {
        if (!['archive', 'releases', 'raw', 'blob'].includes(parts[2])) return
    } else if (url.hostname !== 'codeload.github.com' && url.hostname !== 'raw.githubusercontent.com') return
    if (!/^[\w-]+$/.test(parts[0] ?? '') || !/^[\w.-]+$/.test(parts[1] ?? '')) return
    return `https://github.com/${parts[0]}/${parts[1]}`
}

export async function repositoryReadme(repo: string, request: ReadmeRequest, probe: boolean, signal?: AbortSignal): Promise<string | null> {
    const timeout = AbortSignal.timeout(10_000)
    const path = new URL(repo).pathname
    const response = await request(`https://raw.githubusercontent.com${path}/HEAD/README.md`, {
        credentials: 'omit', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > pluginArchiveByteLimit) {
        await response.body?.cancel().catch(() => undefined)
        if (response.status === 404 || response.status === 410) return null
        throw new Error('无法读取仓库 README.md。')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8', {fatal: true})
    const parts: string[] = []
    let bytes = 0
    try {
        for (; ;) {
            const {done, value} = await reader.read()
            if (done) break
            bytes += value.byteLength
            if (bytes > pluginArchiveByteLimit) throw new Error('插件文档超过大小上限。')
            const part = decoder.decode(value, {stream: true})
            if (probe && part.trim()) return part
            if (!probe) parts.push(part)
        }
        parts.push(decoder.decode())
        const markdown = parts.join('')
        return markdown.trim() ? markdown : null
    } finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
    }
}

export async function readLocalReadme(file: string): Promise<string | null> {
    try {
        const stat = await lstat(file)
        if (!stat.isFile() || !stat.size || stat.size > pluginArchiveByteLimit) return null
        const markdown = new TextDecoder('utf-8', {fatal: true}).decode(await readFile(file))
        return markdown.trim() ? markdown : null
    } catch {
        return null
    }
}
