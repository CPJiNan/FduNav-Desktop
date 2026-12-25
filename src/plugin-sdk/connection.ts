type Handler = (method: string, args: unknown[], signal: AbortSignal) => unknown
type SignalHandler = (name: string, value: unknown) => void

interface PendingRequest {
    timer: ReturnType<typeof setTimeout>

    cleanup(): void

    resolve(value: unknown): void

    reject(reason: Error): void
}

export interface Transport {
    listen(receive: (value: unknown) => void, close: () => void): void

    postMessage(value: unknown): void

    close(): void
}

export class PluginConnection {
    private readonly running = new Map<number, AbortController>()
    private lastId = 0
    private closed = false
    private readonly pending = new Map<number, PendingRequest>()

    constructor(private readonly port: Transport, private readonly handle: Handler,
                private readonly onSignal: SignalHandler, private readonly onClose?: () => void) {
        port.listen(value => void this.receive(value), () => this.close())
    }

    request(method: string, args: unknown[], timeout = 300_000, signal?: AbortSignal): Promise<unknown> {
        if (this.closed || this.pending.size >= 64) return Promise.reject(new Error('插件连接不可用或请求过多。'))
        const id = ++this.lastId
        return new Promise((resolve, reject) => {
            const cancel = (message: string) => {
                this.finish(id, false, message)
                this.port.postMessage({type: 'cancel', id})
            }
            const abort = () => cancel('插件请求已取消。')
            if (signal?.aborted) return reject(new Error('插件请求已取消。'))
            const timer = setTimeout(() => cancel('插件请求超时。'), timeout)
            signal?.addEventListener('abort', abort, {once: true})
            this.pending.set(id, {resolve, reject, timer, cleanup: () => signal?.removeEventListener('abort', abort)})
            try {
                this.port.postMessage({type: 'request', id, method, args})
            } catch {
                this.finish(id, false, '无法传输插件请求。')
            }
        })
    }

    signal(name: string, value?: unknown) {
        if (!this.closed) this.port.postMessage({type: 'signal', name, value})
    }

    close() {
        if (this.closed) return
        this.closed = true
        for (const controller of this.running.values()) controller.abort()
        this.running.clear()
        this.port.close()
        for (const id of this.pending.keys()) this.finish(id, false, '插件连接已关闭。')
        this.onClose?.()
    }

    private finish(id: number, ok: boolean, data: unknown) {
        const request = this.pending.get(id)
        if (!request) return
        request.cleanup()
        clearTimeout(request.timer)
        this.pending.delete(id)
        if (ok) request.resolve(data)
        else request.reject(new Error(typeof data === 'string' ? data : '插件请求失败。'))
    }

    private reply(id: number, ok: boolean, value: unknown) {
        if (!this.closed) this.port.postMessage({type: 'result', id, ok, value})
    }

    private async receive(value: unknown) {
        if (this.closed || !value || typeof value !== 'object') return
        const message = value as Record<string, unknown>
        if (message.type === 'signal' && typeof message.name === 'string') {
            this.onSignal(message.name, message.value)
            return
        }
        const id = message.id
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return
        if (message.type === 'cancel') {
            this.running.get(id)?.abort()
            return
        }
        if (message.type === 'result') {
            this.finish(id, message.ok === true, message.value)
            return
        }
        if (message.type !== 'request' || typeof message.method !== 'string' || !Array.isArray(message.args)) return
        if (this.running.size >= 64 || this.running.has(id)) {
            this.reply(id, false, '插件请求过多。')
            return
        }
        const controller = new AbortController()
        this.running.set(id, controller)
        try {
            const result = await this.handle(message.method, message.args, controller.signal)
            this.reply(id, true, result)
        } catch (error) {
            this.reply(id, false, error instanceof Error ? error.message : '插件请求失败。')
        } finally {
            this.running.delete(id)
        }
    }
}
