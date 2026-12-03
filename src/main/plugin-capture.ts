import type {Debugger} from 'electron'
import {EventEmitter} from 'node:events'
import type {CaptureOptions} from '../shared/plugin-access'
import {protectedResource} from './plugin-resources'
import {timeout} from './plugin-network'

export function captureRules(options: CaptureOptions, origins: Set<string>) {
    if (!Array.isArray(options?.rules) || !options.rules.length || options.rules.length > 8) throw new Error('需要声明 1–8 条采集规则')
    const names = new Set<string>()
    return options.rules.map(rule => {
        if (!rule || typeof rule.name !== 'string' || !/^[a-z][a-z0-9_-]{0,47}$/i.test(rule.name) ||
            names.has(rule.name) || (rule.method ?? 'GET') !== 'GET') throw new Error('采集规则无效')
        const url = new URL(rule.urlPattern)
        const resource = protectedResource(url)
        if (url.username || url.password || !origins.has(url.origin) || !resource) throw new Error('采集资源未获准')
        names.add(rule.name)
        return {name: rule.name, url: url.href, project: resource.project}
    })
}

export class ResponseCollector {
    private rules: ReturnType<typeof captureRules> = []
    private pending = new Map<string, string>()
    private results = new Map<string, unknown>()
    private events = new EventEmitter()
    private waiting = false
    private closed = false
    private generation = 0

    constructor(private api: Debugger, private origins: Set<string>, private check: () => void) {
    }

    async start(initial?: CaptureOptions) {
        if (initial) this.rules = captureRules(initial, this.origins)
        this.api.attach()
        this.api.on('message', this.message)
        await this.api.sendCommand('Network.enable', {maxTotalBufferSize: 2097152, maxResourceBufferSize: 262144})
    }

    async capture(options: CaptureOptions) {
        if (this.closed || this.waiting) throw new Error('窗口已关闭或已有采集等待中')
        const rules = captureRules(options, this.origins)
        const duration = timeout(options.timeoutMs, 30000)
        this.rules = rules
        const ready = () => rules.every(rule => this.results.has(rule.url))
        this.waiting = true
        try {
            if (!ready()) await new Promise<void>((resolve, reject) => {
                const received = () => {
                    if (ready()) finish()
                }
                const closed = () => finish(new Error('窗口已关闭'))
                const timer = setTimeout(() => finish(new Error('采集超时')), duration)
                const finish = (error?: Error) => {
                    clearTimeout(timer)
                    this.events.off('data', received).off('closed', closed)
                    if (error) reject(error)
                    else resolve()
                }
                this.events.on('data', received).once('closed', closed)
            })
            this.check()
            return Object.fromEntries(rules.map(rule => [rule.name, this.results.get(rule.url)]))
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

    private message = async (_event: Electron.Event, method: string, data: Record<string, any>) => {
        const id = data.requestId
        if (method === 'Network.requestWillBeSent') {
            this.pending.delete(id)
            if (this.pending.size < 16 && data.request.method === 'GET' && this.rules.some(rule => rule.url === data.request.url)) {
                this.pending.set(id, data.request.url)
            }
            return
        }
        const url = this.pending.get(id)
        if (!url) return
        if (method === 'Network.loadingFailed' || method === 'Network.responseReceived' &&
            (data.response.url !== url || data.response.status !== 200)) this.pending.delete(id)
        if (method !== 'Network.loadingFinished') return
        this.pending.delete(id)
        const rule = this.rules.find(rule => rule.url === url)
        if (!rule || this.results.has(url) || data.encodedDataLength > 262144) return
        const generation = this.generation
        try {
            this.check()
            const result = await this.api.sendCommand('Network.getResponseBody', {requestId: id})
            if (this.closed || this.generation !== generation || typeof result.body !== 'string' || result.body.length > 350000) return
            this.check()
            const bytes = Buffer.from(result.body, result.base64Encoded ? 'base64' : 'utf8')
            if (bytes.length > 262144) return
            this.results.set(url, rule.project(bytes.toString()))
            this.events.emit('data')
        } catch {
            return
        }
    }

    private reset() {
        this.generation++
        this.rules = []
        this.pending.clear()
        this.results.clear()
    }
}
