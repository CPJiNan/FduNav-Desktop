import {type PluginLlmBridge, type PluginLlmDelta, validPluginLlmRequestId} from '../../../shared/plugin-llm'

export class PluginLlmConnection {
    private readonly requests = new Map<string, string>()
    private unsubscribe?: () => void
    private closed = false

    constructor(private readonly bridge: PluginLlmBridge, private readonly pluginId: string) {
    }

    async invoke(action: unknown, input: unknown) {
        if (this.closed) throw new Error('插件连接已关闭。')
        if (action === 'cancel') {
            const internalId = typeof input === 'string' ? this.requests.get(input) : undefined
            return internalId ? this.call('cancel', internalId) : false
        }
        if (action === 'status') return this.call('status')
        if (action !== 'complete' && action !== 'stream') throw new Error('未知模型调用。')
        const value = input as { requestId?: unknown; messages?: unknown } | null
        const requestId = value?.requestId
        if (!validPluginLlmRequestId(requestId) || this.requests.has(requestId)) throw new Error('模型请求编号无效。')
        const internalId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        this.requests.set(requestId, internalId)
        try {
            return await this.call(action, {requestId: internalId, messages: value?.messages})
        } finally {
            this.requests.delete(requestId)
        }
    }

    subscribe(publish: (delta: PluginLlmDelta) => void) {
        if (this.closed || this.unsubscribe) return
        this.unsubscribe = this.bridge.onDelta(delta => {
            if (delta.pluginId !== this.pluginId) return
            for (const [requestId, internalId] of this.requests) {
                if (delta.requestId === internalId) {
                    publish({...delta, requestId})
                    break
                }
            }
        })
    }

    close() {
        if (this.closed) return
        this.closed = true
        this.unsubscribe?.()
        this.unsubscribe = undefined
        for (const internalId of this.requests.values()) void this.call('cancel', internalId).catch(() => undefined)
        this.requests.clear()
    }

    private async call(action: string, input?: unknown) {
        const result = await this.bridge.invoke(this.pluginId, action, input)
        if (!result.ok) throw new Error(result.error)
        return result.data
    }
}
