import {randomUUID} from 'node:crypto'
import {request as httpsRequest} from 'node:https'
import {Readable} from 'node:stream'
import type {AccountService} from './accounts'
import {redirectTarget} from './plugin-network'

const grantTtl = 30 * 60_000
const rangeLimit = 16 * 1024 * 1024
const forwarded = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

interface MediaGrant {
    pluginId: string
    url: string
    auth?: 'fudan-uis'
    expires: number
}

const grants = new Map<string, MediaGrant>()

export function createMediaGrant(pluginId: string, url: string, auth: 'fudan-uis' | undefined) {
    const now = Date.now()
    for (const [key, value] of grants) if (value.expires <= now) grants.delete(key)
    const token = randomUUID()
    const expires = now + grantTtl
    grants.set(token, {pluginId, url, ...(auth ? {auth} : {}), expires})
    return {token, expires}
}

export function revokeMediaGrants(pluginId: string) {
    for (const [key, value] of grants) if (value.pluginId === pluginId) grants.delete(key)
}

function clampRange(value: string | null) {
    if (!value) return undefined
    const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim())
    if (!match) return null
    const startText = match[1]
    const endText = match[2]
    if (!startText && !endText) return null
    if (!startText) {
        const suffix = Number(endText)
        if (!Number.isFinite(suffix) || suffix <= 0) return null
        return 'bytes=-' + Math.min(suffix, rangeLimit)
    }
    const start = Number(startText)
    if (!Number.isFinite(start)) return null
    if (!endText) return 'bytes=' + start + '-'
    const end = Number(endText)
    if (!Number.isFinite(end) || end < start) return null
    return 'bytes=' + start + '-' + Math.min(end, start + rangeLimit - 1)
}

export function serveMedia(request: Request, url: URL, accounts: AccountService, hosts: string[]): Promise<Response> {
    const token = url.pathname.slice('/__media/'.length)
    const grant = grants.get(token)
    if (!grant || grant.pluginId !== url.hostname || grant.expires <= Date.now()) {
        return Promise.resolve(new Response(null, {status: 404}))
    }
    const range = clampRange(request.headers.get('range'))
    if (range === null) return Promise.resolve(new Response(null, {status: 416}))
    return new Promise(resolve => {
        const done = (response: Response) => {
            resolve(response)
        }
        const fetchMedia = (target: URL, redirects: number) => {
            const headers: Record<string, string> = {}
            if (range) headers.range = range
            if (grant.auth) {
                const cookie = accounts.pluginCookie(target.href)
                if (cookie) headers.cookie = cookie
            }
            const upstream = httpsRequest(target, {method: 'GET', headers}, response => {
                const status = response.statusCode ?? 502
                if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && redirects < 3) {
                    response.resume()
                    try {
                        fetchMedia(redirectTarget(target, response.headers.location, hosts, 'GET', Boolean(grant.auth)), redirects + 1)
                    } catch {
                        done(new Response(null, {status: 502}))
                    }
                    return
                }
                if (status >= 400) {
                    response.resume()
                    done(new Response(null, {status}))
                    return
                }
                const out = new Headers()
                const incoming = new Map(Object.entries(response.headers))
                for (const name of forwarded) {
                    const value = incoming.get(name)
                    if (typeof value === 'string') out.set(name, value)
                }
                out.set('accept-ranges', 'bytes')
                done(new Response(Readable.toWeb(response) as unknown as ReadableStream, {status, headers: out}))
            })
            upstream.on('error', () => {
                done(new Response(null, {status: 502}))
            })
            upstream.setTimeout(30000, () => upstream.destroy(new Error('媒体请求超时')))
            upstream.end()
        }
        fetchMedia(new URL(grant.url), 0)
    })
}
