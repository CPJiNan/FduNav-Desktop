import type {Result} from './accounts'

export interface PluginLlmMessage {
    role: 'system' | 'user'
    content: string
}

export interface PluginLlmRequest {
    requestId: string
    messages: PluginLlmMessage[]
}

export interface PluginLlmDelta {
    pluginId: string
    requestId: string
    text: string
}

export interface PluginLlmAPI {
    status(): Promise<boolean>

    complete(input: PluginLlmRequest): Promise<string>

    stream(input: PluginLlmRequest, onDelta: (text: string) => void): Promise<string>

    cancel(requestId: string): Promise<boolean>
}

export interface PluginLlmBridge {
    invoke(pluginId: string, action: string, input?: unknown): Promise<Result<unknown>>

    onDelta(callback: (delta: PluginLlmDelta) => void): () => void
}

export function validPluginLlmRequestId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
}
