import type {WebContents} from 'electron'
import type {PluginManifest} from '../shared/plugins'
import type {LlmSettingsService} from './llm-settings'
import {completeLlm, type Connection} from './llm-connection'
import {streamLlmWithTools} from './llm-stream'
import {type PluginLlmMessage, type PluginLlmRequest, validPluginLlmRequestId} from '../shared/plugin-llm'
import {asRecord} from './plugin-widget-authorization'

interface Request {
    pluginId: string
    requestId: string
    sender: WebContents
    controller: AbortController
}

const responseLimit = 64000

function parseMessage(input: unknown): PluginLlmMessage {
    const value = asRecord(input)
    if (!value || (value.role !== 'system' && value.role !== 'user') || typeof value.content !== 'string' ||
        value.content.length > 24000 || !value.content.trim()) throw new Error('模型消息或请求编号无效。')
    return {role: value.role, content: value.content}
}

function parseRequest(input: unknown): PluginLlmRequest {
    const value = asRecord(input)
    if (!value || !validPluginLlmRequestId(value.requestId) || !Array.isArray(value.messages) ||
        !value.messages.length || value.messages.length > 20) throw new Error('模型消息或请求编号无效。')
    const messages = Array.from(value.messages as unknown[], parseMessage)
    if (messages.reduce((sum, message) => sum + message.content.length, 0) > 48000) throw new Error('模型消息过长。')
    return {requestId: value.requestId, messages}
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
            if (!validPluginLlmRequestId(input)) return false
            const found = [...this.active].find(item => item.pluginId === pluginId && item.sender === sender && item.requestId === input)
            found?.controller.abort()
            return !!found
        }
        if (action !== 'complete' && action !== 'stream') throw new Error('未知模型调用。')
        if (sender.isDestroyed()) throw new Error('插件连接已关闭。')
        const value = parseRequest(input)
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
            let content: string
            if (action === 'stream') {
                let received = 0
                const response = await this.stream(connection, value.messages, [], signal, {
                    onDelta: text => {
                        signal.throwIfAborted()
                        received += text.length
                        if (received > responseLimit) throw new Error('模型回复过长。')
                        if (sender.isDestroyed()) throw new Error('插件连接已关闭。')
                        sender.send('plugins:llm-delta', {pluginId, requestId: request.requestId, text})
                    }
                })
                if (response.tool_calls?.length || !response.content) throw new Error('模型未返回有效文本。')
                content = response.content
            } else content = await this.complete(connection, value.messages, signal)
            signal.throwIfAborted()
            if (!this.manifest(pluginId).permissions.includes('llmGenerate')) throw new Error('插件模型生成权限已撤销。')
            if (content.length > responseLimit) throw new Error('模型回复过长。')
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
