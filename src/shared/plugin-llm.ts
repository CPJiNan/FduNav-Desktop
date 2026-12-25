export type PluginLlmContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }

export interface PluginLlmMessage {
    role: 'system' | 'user'
    content: string | PluginLlmContentPart[]
}

export interface PluginLlmRequest {
    requestId: string
    messages: PluginLlmMessage[]
}

export function validPluginLlmRequestId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
}
