import {lookup} from 'node:dns/promises'
import {addAbortListener} from 'node:events'
import type {IncomingMessage} from 'node:http'
import {request} from 'node:https'
import {isIPv4} from 'node:net'
import {createBrotliDecompress, createGunzip, createInflate} from 'node:zlib'
import type {ExternalRequest} from '../shared/plugin-access'
import {pickResponseHeaders, responseHeaderNames} from './plugin-headers'
import {checkedTarget} from './plugin-hosts'

const byteLimit = 8 * 1024 * 1024
const requestHeaders = new Set(['accept', 'accept-language', 'access-token', 'content-type'])

export function publicIPv4(address: string) {
    if (!isIPv4(address)) return false
    const [a, b, c] = address.split('.').map(Number)
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127 ||
        a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 &&
        (b === 168 || b === 0 || b === 88 && c === 99) || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) ||
        a === 203 && b === 0 && c === 113)
}

export async function limitedBody(chunks: AsyncIterable<Uint8Array>) {
    const parts: Buffer[] = []
    let length = 0
    for await (const chunk of chunks) {
        length += chunk.length
        if (length > byteLimit) throw new RangeError('响应超过 8 MiB')
        parts.push(Buffer.from(chunk))
    }
    return Buffer.concat(parts, length)
}

async function responseBody(response: IncomingMessage) {
    const encoding = String(response.headers['content-encoding'] ?? 'identity').toLowerCase()
    if (encoding === 'identity') return limitedBody(response)
    const decoder = encoding === 'gzip' ? createGunzip()
        : encoding === 'deflate' ? createInflate()
            : encoding === 'br' ? createBrotliDecompress() : null
    if (!decoder) throw new Error('响应编码不支持')
    response.on('error', error => decoder.destroy(error))
    response.pipe(decoder)
    try {
        return await limitedBody(decoder)
    } finally {
        decoder.destroy()
    }
}

export function timeout(value: unknown, fallback = 15000, max = 60000) {
    if (value === undefined) return fallback
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
        throw new Error(`超时范围为 1–${max} 毫秒`)
    }
    return value
}

export async function withinDeadline<T>(work: Promise<T>, signal: AbortSignal) {
    signal.throwIfAborted()
    let listener: Disposable | undefined
    try {
        return await Promise.race([work, new Promise<never>((_resolve, reject) => {
            listener = addAbortListener(signal, () => {
                reject(new Error('请求已取消或超时'));
            })
        })])
    } finally {
        listener?.[Symbol.dispose]()
    }
}

export function redirectTarget(current: URL, location: string, hosts: string[], method: string, hasCredential = false) {
    const next = checkedTarget(new URL(location, current).href, hosts)
    if (next.origin !== current.origin && hasCredential) throw new Error('带凭据的请求不允许跨站重定向')
    if (next.origin !== current.origin && !['GET', 'HEAD'].includes(method)) throw new Error('禁止跨站重放请求')
    return next
}

export async function network(input: ExternalRequest, hosts: string[], signal: AbortSignal, cookie?: string) {
    let url = checkedTarget(input.url, hosts)
    const method = input.method ?? 'GET'
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) throw new Error('请求方法无效')
    const format = input.responseType ?? 'text'
    if (!['text', 'json', 'base64', 'dataUrl'].includes(format)) throw new Error('响应格式无效')
    const requestedHeaders = responseHeaderNames(input.responseHeaders)
    const headers: Record<string, string> = {'accept-encoding': 'gzip, deflate, br'}
    for (const [key, value] of Object.entries(input.headers ?? {})) {
        if (!requestHeaders.has(key.toLowerCase()) || typeof value !== 'string' || value.length > 4096) throw new Error('请求头未获准')
        headers[key.toLowerCase()] = value
    }
    const rawBody: unknown = input.body
    let body: string | undefined
    if (rawBody === undefined || typeof rawBody === 'string') body = rawBody
    else {
        if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) throw new Error('请求体格式无效')
        body = JSON.stringify(rawBody)
        headers['content-type'] ??= 'application/json'
    }
    if (body !== undefined && (['GET', 'HEAD'].includes(method) || Buffer.byteLength(body) > 262144)) throw new Error('请求体无效或过大')
    if (cookie) headers.cookie = cookie
    for (let hop = 0; hop <= 5; hop++) {
        const addresses = await withinDeadline(lookup(url.hostname, {family: 4, all: true}), signal)
        signal.throwIfAborted()
        if (!addresses.length || !addresses.every(item => publicIPv4(item.address))) throw new Error('目标网络未获准')
        const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
            const req = request(url, {
                method, headers, agent: false, family: 4, signal,
                lookup: (_host, _options, callback) => {
                    callback(null, addresses[0].address, 4);
                }
            }, resolve)
            req.on('error', reject)
            req.end(body)
        })
        try {
            const status = response.statusCode ?? 0
            if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
                if (cookie || input.auth || !['GET', 'HEAD'].includes(method)) throw new Error('该请求不允许重定向')
                url = redirectTarget(url, response.headers.location, hosts, method, Object.hasOwn(headers, 'access-token'))
                continue
            }
            const hasBody = method !== 'HEAD' && status !== 204 && status !== 205 && status !== 304
            if (hasBody && Number(response.headers['content-length']) > byteLimit) throw new Error('响应过大')
            const bytes = hasBody ? await responseBody(response) : Buffer.alloc(0)
            const type = (response.headers['content-type'] ?? '').split(';')[0].toLowerCase()
            let result: unknown = bytes.toString()
            if (format === 'json') result = bytes.length ? JSON.parse(bytes.toString()) : null
            if (format === 'base64') result = bytes.toString('base64')
            if (format === 'dataUrl' && !hasBody) result = null
            if (format === 'dataUrl' && hasBody) {
                if (!/^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(type)) throw new Error('仅支持静态图片类型')
                result = 'data:' + type + ';base64,' + bytes.toString('base64')
            }
            const responseHeaders = pickResponseHeaders(response.headers, requestedHeaders)
            responseHeaders['content-type'] = type
            return {status, ok: status >= 200 && status < 300, headers: responseHeaders, body: result}
        } finally {
            response.destroy()
        }
    }
    throw new Error('重定向次数过多')
}
