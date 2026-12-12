import type {Debugger} from 'electron'
import {EventEmitter} from 'node:events'
import type {CapturedResponse, CaptureMethod, CaptureOptions, CaptureResult} from '../shared/plugin-access'
import {parseResponseBody} from './plugin-resources'
import {pickResponseHeaders, responseHeaderNames} from './plugin-headers'
import {timeout} from './plugin-network'

const maxResponseBytes = 8 * 1024 * 1024
const maxTotalBytes = 16 * 1024 * 1024
const maxPending = 64
const settleMs = 250

interface Rule {
    name: string
    method: CaptureMethod
    pattern: string
    match: (url: string) => boolean
}

interface NetworkEvent {
    requestId?: string
    request?: { url?: unknown; method?: unknown }
    response?: { url?: unknown; status?: unknown; headers?: Record<string, unknown> }
    encodedDataLength?: number
}

interface Pending {
    url: string
    rules: string[]
    status: number
    headers: Record<string, string>
}

export function captureRules(options: {
    rules: (CaptureOptions['rules'][number] | null)[]
} | null, origins: Set<string>) {
    if (!Array.isArray(options?.rules) || !options.rules.length || options.rules.length > 8) throw new Error('需要声明 1–8 条采集规则')
    const names = new Set<string>()
    return options.rules.map(rule => {
        if (!rule || typeof rule.name !== 'string' || !/^[a-z][a-z0-9_-]{0,47}$/i.test(rule.name) || names.has(rule.name)) {
            throw new Error('采集规则无效')
        }
        const method = String(rule.method ?? 'GET').toUpperCase()
        if (method !== 'GET' && method !== 'POST') throw new Error('采集方法仅支持 GET 或 POST')
        if (typeof rule.urlPattern !== 'string' || !rule.urlPattern || rule.urlPattern.length > 2048) {
            throw new Error('采集地址无效')
        }
        const star = rule.urlPattern.indexOf('*')
        if (star !== -1 && (star !== rule.urlPattern.length - 1 || rule.urlPattern.indexOf('*', star + 1) !== -1)) {
            throw new Error('采集地址仅支持末尾通配符')
        }
        const prefix = star === -1 ? rule.urlPattern : rule.urlPattern.slice(0, -1)
        let url: URL
        try {
            url = new URL(prefix)
        } catch {
            throw new Error('采集地址无效')
        }
        if (url.username || url.password || url.hash || !origins.has(url.origin)) throw new Error('采集资源未获准')
        names.add(rule.name)
        return {
            name: rule.name,
            method: method as CaptureMethod,
            pattern: rule.urlPattern,
            match: (value: string) => {
                try {
                    if (new URL(value).origin !== url.origin) return false
                } catch {
                    return false
                }
                return star === -1 ? value === rule.urlPattern : value.startsWith(prefix)
            }
        }
    })
}

export class ResponseCollector {
    private rules: Rule[] = []
    private pending = new Map<string, Pending>()
    private results = new Map<string, CapturedResponse[]>()
    private events = new EventEmitter()
    private waiting = false
    private closed = false
    private multiple = false
    private responseHeaders = responseHeaderNames(undefined)
    private totalBytes = 0
    private generation = 0
    private configuration = ''

    constructor(private api: Debugger, private origins: Set<string>, private check: () => void) {
    }

    async start(initial?: CaptureOptions) {
        if (initial) this.configure(initial)
        this.api.attach()
        this.api.on('message', this.message)
        await this.api.sendCommand('Network.enable', {
            maxTotalBufferSize: maxTotalBytes,
            maxResourceBufferSize: maxResponseBytes
        })
    }

    async capture(options: CaptureOptions): Promise<CaptureResult> {
        if (this.closed || this.waiting) throw new Error('窗口已关闭或已有采集等待中')
        const duration = timeout(options.timeoutMs, 30000, 300000)
        const rules = this.configure(options)
        const multiple = this.multiple
        const ready = () => rules.every(rule => (this.results.get(rule.name)?.length ?? 0) > 0)
        this.waiting = true
        try {
            if (!ready() || multiple) await new Promise<void>((resolve, reject) => {
                let timer: ReturnType<typeof setTimeout>
                let settle: ReturnType<typeof setTimeout> | undefined
                let done = false
                const finish = (error?: Error) => {
                    if (done) return
                    done = true
                    clearTimeout(timer)
                    if (settle) clearTimeout(settle)
                    this.events.off('data', received).off('closed', closed)
                    if (error) reject(error)
                    else resolve()
                }
                const received = () => {
                    if (!ready()) return
                    if (!multiple) {
                        finish()
                        return
                    }
                    if (settle) clearTimeout(settle)
                    settle = setTimeout(() => {
                        finish();
                    }, settleMs)
                }
                const closed = () => {
                    finish(new Error('窗口已关闭'));
                }
                timer = setTimeout(() => {
                    finish(new Error('采集超时'));
                }, duration)
                this.events.on('data', received).once('closed', closed)
                received()
            })
            this.check()
            return Object.fromEntries(rules.map(rule => {
                const hits = this.results.get(rule.name) ?? []
                return [rule.name, multiple ? hits : hits.at(-1) ?? null]
            }))
        } finally {
            this.waiting = false
            this.reset()
        }
    }

    close() {
        this.closed = true
        this.reset()
        this.api.off('message', this.message)
        this.events.emit('closed')
    }

    private configure(options: CaptureOptions) {
        const rules = captureRules(options, this.origins)
        const headers = responseHeaderNames(options.responseHeaders)
        const multiple = options.multiple === true
        const signature = JSON.stringify([rules.map(r => [r.name, r.method, r.pattern]).sort(), [...headers].sort(), multiple])
        if (signature !== this.configuration) this.reset()
        this.configuration = signature
        this.rules = rules
        this.multiple = multiple
        this.responseHeaders = headers
        return rules
    }

    private message = (_event: Electron.Event, method: string, data: NetworkEvent | null) => {
        if (!data) return
        void this.handleMessage(method, data).catch(() => {
            if (typeof data.requestId === 'string') this.pending.delete(data.requestId)
        })
    }

    private async handleMessage(method: string, data: NetworkEvent) {
        const id = data.requestId
        if (typeof id !== 'string') return
        if (method === 'Network.requestWillBeSent') {
            this.pending.delete(id)
            const {url, method: verb} = data.request ?? {}
            if (typeof url !== 'string' || typeof verb !== 'string') return
            const names = this.rules.filter(rule => rule.method === verb.toUpperCase() && rule.match(url))
                .map(rule => rule.name)
            if (names.length && this.pending.size < maxPending) {
                this.pending.set(id, {url, rules: names, status: 0, headers: {}})
            }
            return
        }
        const pending = this.pending.get(id)
        if (!pending) return
        if (method === 'Network.loadingFailed') {
            this.pending.delete(id)
            return
        }
        if (method === 'Network.responseReceived') {
            const response = data.response
            const status = Number(response?.status)
            if (!response || response.url !== pending.url || !Number.isSafeInteger(status) || status < 200 || status >= 300) {
                this.pending.delete(id)
                return
            }
            pending.status = status
            pending.headers = pickResponseHeaders(
                response.headers && typeof response.headers === 'object' ? response.headers : {},
                this.responseHeaders
            )
            return
        }
        if (method !== 'Network.loadingFinished') return
        this.pending.delete(id)
        if (!pending.status || (data.encodedDataLength ?? 0) > maxResponseBytes) return
        const names = pending.rules.filter(name => this.rules.some(rule => rule.name === name))
        if (!names.length) return
        const generation = this.generation
        try {
            this.check()
            const result = await this.api.sendCommand('Network.getResponseBody', {requestId: id})
            if (this.closed || this.generation !== generation || typeof result.body !== 'string') return
            const bytes = Buffer.from(result.body, result.base64Encoded ? 'base64' : 'utf8')
            if (bytes.length > maxResponseBytes || this.totalBytes + bytes.length > maxTotalBytes) return
            this.check()
            this.totalBytes += bytes.length
            const hit = {
                url: pending.url,
                status: pending.status,
                headers: pending.headers,
                body: parseResponseBody(bytes.toString())
            }
            for (const name of names) this.add(name, hit)
        } catch {
            return
        }
    }

    private add(name: string, hit: CapturedResponse) {
        const hits = this.results.get(name) ?? []
        this.results.set(name, this.multiple ? [...hits, hit] : [hit])
        this.events.emit('data')
    }

    private reset() {
        this.generation++
        this.configuration = ''
        this.rules = []
        this.pending.clear()
        this.results.clear()
        this.multiple = false
        this.responseHeaders = responseHeaderNames(undefined)
        this.totalBytes = 0
    }
}
