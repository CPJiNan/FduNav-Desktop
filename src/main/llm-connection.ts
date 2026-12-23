import {asciiControl} from '../shared/control-characters.ts'
import type {LlmConnectionTest} from '../shared/llm'
import {defaultConnectionTestPrompt} from '../shared/llm-prompts.ts'

export interface Connection {
    baseUrl: string;
    model: string;
    apiKey: string
    responseLimitMiB: number
}

export interface LlmUsage {
    promptTokens: number | null;
    completionTokens: number | null;
    cacheHitTokens: number | null;
    cacheMissTokens: number | null
}

export type ChatContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export interface ChatMessage {
    role: 'system' | 'user';
    content: string | ChatContentPart[]
}

export interface ToolCall {
    id: string
    type: 'function'
    function: { name: string; arguments: string }
}

export type ToolChatMessage = ChatMessage | {
    role: 'assistant';
    content: string | null;
    tool_calls?: ToolCall[];
    reasoning_content?: string
} |
    { role: 'tool'; tool_call_id: string; content: string }

export interface ChatTool {
    type: 'function'
    function: { name: string; description: string; parameters: Record<string, unknown> }
}

export function readUsage(value: unknown): LlmUsage {
    const v = value && typeof value === 'object' ? value as Record<string, unknown> : {}
    const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null
    return {
        promptTokens: count(v.prompt_tokens), completionTokens: count(v.completion_tokens),
        cacheHitTokens: count(v.prompt_cache_hit_tokens), cacheMissTokens: count(v.prompt_cache_miss_tokens)
    }
}

export async function completeLlm(connection: Connection, messages: ChatMessage[], signal: AbortSignal,
                                  request: typeof fetch = fetch, onUsage?: (usage: LlmUsage, elapsedMs: number) => void): Promise<string> {
    const started = performance.now()
    let usage: unknown
    try {
        const data = await requestLlmJson(connection, '/chat/completions', {
            method: 'POST', body: JSON.stringify({model: connection.model, messages, stream: false}),
        }, request, 60_000, signal)
        const payload = data as {
            error?: unknown;
            usage?: unknown;
            choices?: { message?: { content?: unknown } }[]
        } | null
        usage = payload?.usage
        const content = Array.isArray(payload?.choices) ? payload.choices[0]?.message?.content : undefined
        if (payload?.error || typeof content !== 'string' || !content.trim()) throw new Error('模型未返回有效内容。')
        return content
    } finally {
        onUsage?.(readUsage(usage), performance.now() - started)
    }
}

function statusError(status: number): string {
    if (status === 401) return '认证失败，请检查 API Key（HTTP 401）。'
    if (status === 403) return '访问被拒绝，请检查账号或模型权限（HTTP 403）。'
    if (status === 404) return '未找到接口或模型，请检查接口地址和模型名称（HTTP 404）。'
    if (status === 429) return '请求受限，请检查额度或稍后重试（HTTP 429）。'
    if (status >= 500) return `模型服务暂时不可用（HTTP ${status}）。`
    return `请求失败，请检查接口地址、模型名称及接口兼容性（HTTP ${status}）。`
}

export async function testLlmConnection(connection: Connection, request: typeof fetch = fetch,
                                        timeoutMs = 30_000, enabledSignal?: AbortSignal,
                                        prompt = defaultConnectionTestPrompt): Promise<LlmConnectionTest> {
    const start = performance.now()
    const data = await requestLlmJson(connection, '/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
            model: connection.model,
            messages: [{role: 'user', content: prompt}],
            stream: false
        }),
    }, request, timeoutMs, enabledSignal)
    const payload = data as { error?: unknown; choices?: { message?: { content?: unknown } }[] } | null
    const content = Array.isArray(payload?.choices) ? payload.choices[0]?.message?.content : undefined
    if (payload?.error || typeof content !== 'string' || !content.trim()) {
        throw new Error('接口未返回有效的模型回复，请确认支持 Chat Completions。')
    }
    return {elapsedMs: Math.round(performance.now() - start)}
}

export async function fetchLlmModels(connection: Connection, request: typeof fetch = fetch,
                                     timeoutMs = 30_000, enabledSignal?: AbortSignal): Promise<string[]> {
    const data = await requestLlmJson(connection, '/models', {method: 'GET'}, request, timeoutMs, enabledSignal)
    const payload = data as { error?: unknown; data?: ({ id?: unknown } | null)[] } | null
    if (payload?.error || !Array.isArray(payload?.data)) throw new Error('接口未返回有效的模型列表，请确认支持 /models。')
    const models = [...new Set(payload.data.map(item => item?.id).filter((id): id is string =>
        typeof id === 'string' && !!id.trim() && id.length <= 200 && !asciiControl.test(id)))].sort()
    if (!models.length) throw new Error('该接口未返回可用模型。')
    return models
}

class TransientLlmError extends Error {
}

class ResponseLimitError extends Error {
}

function responseLimitBytes(connection: Connection): number {
    return connection.responseLimitMiB * 1024 * 1024
}

export function llmUrl(baseUrl: string, path: string): string {
    const url = new URL(baseUrl)
    url.pathname = url.pathname.replace(/\/+$/, '') + path
    return url.href
}

async function requestLlmJson(connection: Connection, path: string, init: RequestInit,
                              request: typeof fetch, timeoutMs: number, enabledSignal?: AbortSignal): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await requestLlmJsonOnce(connection, path, init, request, timeoutMs, enabledSignal)
        } catch (error) {
            if (!(error instanceof TransientLlmError) || attempt >= 2 || enabledSignal?.aborted) throw error
            await new Promise<void>((resolve, reject) => {
                const abort = () => {
                    clearTimeout(timer);
                    reject(new Error('LLM 请求已取消。'))
                }
                const timer = setTimeout(() => {
                    enabledSignal?.removeEventListener('abort', abort);
                    resolve()
                }, attempt === 0 ? 1000 : 3000)
                enabledSignal?.addEventListener('abort', abort, {once: true})
                if (enabledSignal?.aborted) abort()
            })
        }
    }
}

async function requestLlmJsonOnce(connection: Connection, path: string, init: RequestInit,
                                  request: typeof fetch, timeoutMs: number, enabledSignal?: AbortSignal): Promise<unknown> {
    if (enabledSignal?.aborted) throw new Error('LLM 已禁用。')
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = enabledSignal ? AbortSignal.any([timeout, enabledSignal]) : timeout
    let response: Response
    try {
        response = await request(llmUrl(connection.baseUrl, path), {
            ...init, redirect: 'error', signal,
            headers: {
                'Content-Type': 'application/json', Accept: 'application/json',
                ...(connection.apiKey ? {Authorization: `Bearer ${connection.apiKey}`} : {})
            },
        })
    } catch {
        if (enabledSignal?.aborted) throw new Error('LLM 已禁用。')
        if (signal.aborted) throw new Error('连接超时，请稍后重试。')
        throw new TransientLlmError('无法连接模型服务，请检查接口地址、网络或证书；接口不能重定向。')
    }
    if (!response.ok) {
        await response.body?.cancel().catch(() => {
        })

        if (response.status === 429 || response.status >= 500) throw new TransientLlmError(statusError(response.status))
        throw new Error(statusError(response.status))
    }
    const reader = response.body?.getReader()
    if (!reader) throw new Error('接口未返回有效内容。')
    const chunks: Uint8Array[] = []
    const maxBytes = responseLimitBytes(connection)
    let size = 0
    try {
        for (; ;) {
            const {done, value} = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > maxBytes) throw new ResponseLimitError(
                `接口响应超过 ${connection.responseLimitMiB} MiB 限制，请在 LLM 设置中调高响应上限或稍后重试。`)
            chunks.push(value)
        }
    } catch (error) {
        if (enabledSignal?.aborted) throw new Error('LLM 已禁用。')
        if (error instanceof ResponseLimitError) throw error
        if (!signal.aborted && error instanceof TypeError) throw new TransientLlmError('接口响应读取失败，请稍后重试。')
        throw new Error(signal.aborted ? '连接超时，请稍后重试。' : '接口响应读取失败或内容过大。')
    } finally {
        await reader.cancel().catch(() => {
        })
        reader.releaseLock()
    }
    let data: unknown
    if (enabledSignal?.aborted) throw new Error('LLM 已禁用。')
    try {
        data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
        throw new Error('接口未返回有效 JSON，请检查基础接口地址。')
    }
    return data
}
