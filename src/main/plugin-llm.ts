import type {WebContents} from 'electron'
import type {PluginManifest} from '../shared/plugins'
import type {LlmSettingsService} from './llm-settings'
import {completeLlm, type Connection} from './llm-connection'
import {streamLlmWithTools} from './llm-stream'
import type {PluginLlmMessage} from '../shared/plugin-llm'

interface Request {
    pluginId: string
    requestId: string
    sender: WebContents
    controller: AbortController
}

export class PluginLlmManager {
    private readonly active = new Set<Request>()

    constructor(private readonly llm: LlmSettingsService, private readonly manifest: (id: string) => PluginManifest,
                private readonly complete = completeLlm, private readonly stream = streamLlmWithTools) {
    }

    async invoke(pluginId: string, action: string, input: unknown, sender: WebContents) {
        if (!this.manifest(pluginId).permissions.includes('llmGenerate')) throw new Error('插件未声明模型生成权限。')
        if (action === 'status') return this.llm.get().enabled
        if (action === 'cancel') {
            const found = [...this.active].find(item => item.pluginId === pluginId && item.sender === sender && item.requestId === input)
            found?.controller.abort()
            return !!found
        }
        if (action !== 'complete' && action !== 'stream') throw new Error('未知模型调用。')
        const value = input as {requestId?: unknown; messages?: unknown} | null
        if (!value || typeof value.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value.requestId) ||
            !Array.isArray(value.messages) || !value.messages.length || value.messages.length > 20 ||
            value.messages.some(message => !message || (message.role !== 'system' && message.role !== 'user') ||
                typeof message.content !== 'string' || !message.content.trim() || message.content.length > 24000) ||
            value.messages.reduce((sum, message) => sum + message.content.length, 0) > 48000) {
            throw new Error('模型消息或请求编号无效。')
        }
        const same = [...this.active].filter(item => item.pluginId === pluginId)
        if (this.active.size >= 8 || same.length >= 2 || same.some(item => item.sender === sender && item.requestId === value.requestId))
            throw new Error('模型请求过多或编号重复。')
        const request = {pluginId, requestId: value.requestId, sender, controller: new AbortController()}
        this.active.add(request)
        let connection: Connection | undefined
        try {
            const signal = AbortSignal.any([request.controller.signal, this.llm.getRequestSignal(), AbortSignal.timeout(240000)])
            connection = await this.llm.getConnection()
            signal.throwIfAborted()
            const messages: PluginLlmMessage[] = value.messages.map(message => ({role: message.role, content: message.content}))
            let content: string
            if (action === 'stream') {
                const response = await this.stream(connection, messages, [], signal, {onDelta: text => {
                    if (!signal.aborted && !sender.isDestroyed()) sender.send('plugins:llm-delta', {pluginId, requestId: request.requestId, text})
                }})
                if (response.tool_calls?.length || !response.content) throw new Error('模型未返回有效文本。')
                content = response.content
            } else content = await this.complete(connection, messages, signal)
            signal.throwIfAborted()
            this.manifest(pluginId)
            if (content.length > 64000) throw new Error('模型回复过长。')
            return content
        } finally {
            if (connection) connection.apiKey = ''
            this.active.delete(request)
        }
    }

    cancelSender(sender: WebContents) {
        for (const request of this.active) if (request.sender === sender) request.controller.abort()
    }

    cancelPlugin(pluginId: string) {
        for (const request of this.active) if (request.pluginId === pluginId) request.controller.abort()
    }

    dispose() {
        for (const request of this.active) request.controller.abort()
    }
}
