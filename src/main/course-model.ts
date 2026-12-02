import type {ChatMessage} from './llm-connection'

export type CourseModel = (messages: ChatMessage[], signal: AbortSignal) => Promise<string>

export function parseCourseJson(text: string): Record<string, unknown> {
    const value = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('智能筛选返回格式无效。')
    return value
}
