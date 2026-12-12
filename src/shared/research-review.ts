import type {ResearchSource, ResearchToolName} from './research'

export interface ReviewFact {
    claim: string
    sourceId: string
    qualification: string
}

export interface ReviewAudit {
    corrections: string[]
    requiredActions: ResearchToolName[]
    facts: ReviewFact[]
}

const reviewActionNames: ResearchToolName[] = [
    'search_web', 'read_web', 'search_campus_posts', 'read_campus_thread',
    'search_course_reviews', 'read_course_reviews',
]

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function retrievalForbidden(question: string): boolean {
    return /(?:不要|不再|不用|无需|禁止)(?:再)?(?:搜索|检索|查找|查阅)|只(?:依据|根据|用)(?:已有|现有)/.test(question)
}

// A list following 课程组 belongs to the course search, even when it uses # like a campus post.
function withoutCourseGroups(text: string, ids: string[]) {
    const first = /课程组\s*(?:ID|编号|号)?\s*[#＃]?\s*([1-9]\d*)/gi
    const next = /\s*[、，和及]\s*[#＃]\s*([1-9]\d*)/y
    let rest = '', offset = 0
    for (const match of text.matchAll(first)) {
        rest += text.slice(offset, match.index)
        ids.push(match[1])
        offset = match.index + match[0].length
        next.lastIndex = offset
        let more: RegExpExecArray | null
        while ((more = next.exec(text))) {
            ids.push(more[1])
            offset = next.lastIndex
        }
    }
    return rest + text.slice(offset)
}

export function requestedReads(question: string) {
    const reads = new Map<ResearchToolName, Set<string>>()
    const text = question.replace(/[“「『].*?[”」』]/g, '')
    for (const match of text.matchAll(/(?:^|请|并|再|先|帮我|，|。|；|：)(?:读取|阅读|读一下|读一读)\s*([^。！？；]{0,120})/g)) {
        const target = match[1].split(/(?:然后|之后|并且|并请|并(?:搜索|检索|总结|比较))/)[0]
        const web = [...target.matchAll(/\b(W[1-9]\d{0,5})\b/gi)].map(item => item[1].toUpperCase())
        const course = [...target.matchAll(/\b(D[1-9]\d{0,5})\b/gi)].map(item => item[1].toUpperCase())
        const otherTargets = withoutCourseGroups(target, course)
        const courseRead = course.length > 0 || /课评|课程评价|课程组/.test(target)
        const campusText = courseRead && !/树洞|帖子|洞号|上下文/.test(otherTargets) ? otherTargets.replace(/[#＃]\s*\d+/g, '') : otherTargets
        const campus = [...campusText.matchAll(/(?:洞号\s*[#＃]?\s*|[#＃]\s*)([1-9]\d*)|\b(C[1-9]\d{0,5})\b/gi)].map(item => item.at(1) ?? item[2].toUpperCase())
        if (campus.length || /帖子|树洞|上下文/.test(otherTargets)) reads.set('read_campus_thread', new Set([...(reads.get('read_campus_thread') ?? []), ...campus]))
        if (courseRead) reads.set('read_course_reviews', new Set([...(reads.get('read_course_reviews') ?? []), ...course]))
        if (web.length || /网页|页面|官网/.test(target) || (!courseRead && !campus.length && !/帖子|树洞|上下文/.test(target) && /正文/.test(target))) {
            reads.set('read_web', new Set([...(reads.get('read_web') ?? []), ...web]))
        }
    }
    return reads
}

export function requestedActions(question: string): Set<ResearchToolName> {
    if (retrievalForbidden(question)) return new Set()
    const text = question.replace(/[“「『].*?[”」』]/g, '')
    const actions = new Set<ResearchToolName>()
    for (const match of text.matchAll(/(?:^|请|帮我|先|再|并|同时|然后)(?:搜索|检索|查找|查阅|查)(?!到|无|不|完)([^。！？；]{0,120})/g)) {
        const target = match[1]
        if (/树洞|帖子/.test(target)) actions.add('search_campus_posts')
        if (/课评|课程评价/.test(target)) actions.add('search_course_reviews')
        if (/官网|官方|网页|公开/.test(target) || !/树洞|帖子|课评|课程评价/.test(target)) actions.add('search_web')
    }
    for (const tool of requestedReads(text).keys()) actions.add(tool)
    if (text.includes('只用公开网页') || /(?:对照|比较)[^。！？；]{0,30}官方/.test(text)) actions.add('search_web')
    return actions
}

export function characterLimit(question: string): number | null {
    const matches = [...question.matchAll(/(?:最多|不超过|至多|上限(?:为)?|控制在)\s*(\d{1,5})\s*(?:个)?字|(\d{1,5})\s*字(?:以内|以下)/g)]
    if (!matches.length) return null
    const last = matches[matches.length - 1]
    const value = Number(last.at(1) ?? last[2])
    return Number.isSafeInteger(value) && value > 0 ? value : null
}

export function normalizedText(text: string): string {
    return [...text.normalize('NFKC')].filter(character => /[\p{L}\p{N}]/u.test(character)).join('')
}

export function copiedPostIds(answer: string, sources: readonly ResearchSource[]): string[] {
    const normalized = normalizedText(answer)
    return sources.filter(source => {
        if (source.source !== 'campus' && source.source !== 'danke') return false
        const body = normalizedText(source.snippet)
        return body.length >= 8 && normalized.includes(body)
    }).map(source => source.id)
}

export interface AnswerIssue {
    code: 'unknown_citations' | 'answer_too_long' | 'whole_post_copy'
    ids?: string[]
    actual?: number
    maximum?: number
}

export function answerIssues(answer: string, known: ReadonlySet<string>, limit: number | null,
                             sources: readonly ResearchSource[] = []): AnswerIssue[] {
    const issues: AnswerIssue[] = []
    const unknown = [...new Set([...answer.matchAll(/\[([WwCcDd][1-9][0-9]{0,5})\]/g)]
        .map(match => match[1].toUpperCase()))].filter(id => !known.has(id))
    if (unknown.length) issues.push({code: 'unknown_citations', ids: unknown.sort()})
    if (limit !== null && answer.length > limit) issues.push({
        code: 'answer_too_long',
        actual: answer.length,
        maximum: limit
    })
    const copied = copiedPostIds(answer, sources)
    if (copied.length) issues.push({code: 'whole_post_copy', ids: copied})
    return issues
}

export function shortFailure(limit: number): string {
    for (const text of ['本轮未能生成符合要求的回答，请缩小问题后重试。', '本轮未完成，请重试。', '未完成。', '…']) {
        if (text.length <= limit) return text
    }
    return ''
}

export function fallbackAnswer(reason: string, hasEvidence: boolean): string {
    const text = `本轮未能完成回答：${reason}`
    return `${text}${hasEvidence ? '\n\n已取得部分检索资料，但尚未完成综合核对。' : ''}\n\n可以重新发送此问题。`
}

export function validateAudit(value: unknown): ReviewAudit | null {
    if (!isRecord(value)) return null
    const corrections = Array.isArray(value.corrections) ? value.corrections : []
    if (corrections.length > 8) return null
    const cleanedCorrections: string[] = []
    for (const item of corrections) {
        if (typeof item !== 'string' || !item.trim() || item.length > 800) return null
        cleanedCorrections.push(item.trim())
    }
    const required = Array.isArray(value.requiredActions) ? value.requiredActions : []
    if (required.length > 4) return null
    const actions: ResearchToolName[] = []
    for (const item of required) {
        if (typeof item !== 'string' || !reviewActionNames.includes(item as ResearchToolName)) return null
        if (!actions.includes(item as ResearchToolName)) actions.push(item as ResearchToolName)
    }
    const facts = Array.isArray(value.facts) ? value.facts : []
    if (facts.length > 8) return null
    const cleanedFacts: ReviewFact[] = []
    for (const item of facts) {
        if (!isRecord(item)) return null
        const {claim, sourceId, qualification} = item
        if (typeof claim !== 'string' || !claim.trim() || claim.length > 400) return null
        if (typeof sourceId !== 'string' || !/^[WCD][1-9][0-9]{0,5}$/.test(sourceId)) return null
        if (typeof qualification !== 'string' || !qualification.trim() || qualification.length > 400) return null
        cleanedFacts.push({claim: claim.trim(), sourceId, qualification: qualification.trim()})
    }
    return {corrections: cleanedCorrections, requiredActions: actions, facts: cleanedFacts}
}

export function factCheckErrors(audit: ReviewAudit, evidence: ReadonlyMap<string, ResearchSource>,
                                draft: string): string[] {
    const errors: string[] = []
    if (/\d\s*元|免费/.test(draft) && !audit.facts.length && !audit.corrections.length) {
        errors.push('回答包含费用结论，必须提供 facts 核对记录或明确指出无依据的费用断言。')
    }
    for (const fact of audit.facts) {
        if (!evidence.has(fact.sourceId)) errors.push('facts 必须指向本轮实际取回的非模拟来源编号。')
    }
    return errors
}
