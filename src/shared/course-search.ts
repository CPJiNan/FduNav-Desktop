import type {Result} from './accounts'
import type {CourseGroupSummary, CourseReviewItem, CourseReviewPage} from './course-planning'

export interface CampusPost {
    holeId: number
    floorId: number
    content: string
    timeCreated: string
    timeUpdated: string | null
    truncated: boolean
    redacted: boolean
}
export interface CampusThread {
    id: number
    timeCreated: string
    timeUpdated: string | null
    reply: number | null
}
export interface CampusPage {
    results: CampusPost[]
    offset: number
    limit: number
    rawCount: number
    nextOffset: number | null
    complete: false
    notice: string
    thread?: CampusThread
}
export interface CourseQuery {course: string; teacher: string}
export interface DiscussionPost extends CampusPost {
    relevance: 'relevant' | 'uncertain'
}
export interface DiscussionPage {
    results: DiscussionPost[]
    cursor: string | null
    scanned: number
    excluded: number
    mode: 'llm' | 'basic'
    terms: string[]
    warnings: string[]
}
export interface CourseGroupsPage {
    results: CourseGroupSummary[]
    page: number
    nextPage: number | null
    notice: string
}
export const courseInsightDimensions = {
    grading: '给分情况', teaching: '上课风格', workload: '作业与投入',
    assessment: '考核方式', attendance: '考勤要求', difficulty: '课程难度', advice: '选课建议',
} as const
export type CourseInsightDimension = keyof typeof courseInsightDimensions
export interface CourseInsightEvidence {
    id: string
    sourceId: string
    quote: string
    description: string
    teacher: string
    entity: string
    dimension: CourseInsightDimension
    kind: 'experience' | 'hearsay'
}
export interface CourseInsightSource {
    id: string
    title: string
    kind: 'post' | 'review'
    term: string
}
export interface CourseInsightCard {
    teacher: string
    course: string
    findings: {dimension: CourseInsightDimension; text: string; evidenceIds: string[]; disputed: boolean}[]
    rating: {average: number; count: number} | null
}
export interface CourseInsightReport {
    cards: CourseInsightCard[]
    evidence: CourseInsightEvidence[]
    sources: CourseInsightSource[]
    coverage: {threads: number; completeThreads: number; floors: number; reviews: number; analyzedSources: number; unprocessedSources: number}
    warnings: string[]
    createdAt: string
}
export interface CourseSearchAPI {
    insights(input: CourseQuery): Promise<Result<CourseInsightReport>>
    discussions(input: CourseQuery & {intelligent: boolean; cursor?: string}): Promise<Result<DiscussionPage>>
    groups(input: {query: string; page?: number}): Promise<Result<CourseGroupsPage>>
    reviews(input: {groupId: number; offset?: number; teacher?: string}): Promise<Result<CourseReviewPage>>
    posts(input: {query: string; offset?: number}): Promise<Result<CampusPage>>
    thread(input: {holeId: number; offset?: number}): Promise<Result<CampusPage>>
}

/** Remove explicit commerce, not ordinary requests for learning materials. */
export function isMaterialSale(content: string): boolean {
    const text = content.normalize('NFKC').toLowerCase().replace(/[\s\u200b-\u200d\ufeff·•_*~🈶]/g, '')
        .replace(/有尝|有賞|🈶偿/g, '有偿')
    const material = '(?:资料|题库|真题|答案|笔记|课件|复习包|考研包|网课|回忆卷|历年卷|复习总结|复习整理|期末包|电子版|课程资源|教材|课本|cheatsheet)'
    const cleaned = text.replace(/(?:不卖|不是卖|拒绝卖|不要卖|别卖|勿卖)(?:资料|笔记|课件|教材)/g, '')
    const explicitOffer = new RegExp(`(?:出售|售卖|转卖|转让|卖(?!力)|有偿提供|有偿分享|低价出|打包出|出一份|出一套)[^。！？!?]{0,30}${material}`).test(cleaned) ||
        new RegExp(`(?:^|[，,。！!？?;；])出(?!版|现|示|具|发|题|错)[^。！？!?]{0,24}${material}`).test(cleaned)
    if (explicitOffer) return true
    // Requests for help and free study discussions must survive commerce filtering.
    if (/^(?:求|收一|蹲|有没有|有人有|想买|想求)/.test(text) && !/(?:我这|本人|手里).{0,12}(?:出售|有偿分享|有偿提供)/.test(text)) return false
    const priced = /(?:[¥￥]\d|\d+(?:\.\d+)?(?:元|r|块|米|💰)(?:[^a-z]|$)|付费获取|付费领取|私聊购买|有偿|低价|价格可议|偿分享|偿提供)/i.test(text)
    if (new RegExp(material).test(text) && priced && /有偿|低价|付费获取|付费领取|私聊购买|价格可议|私|联系|加我|dd|小窗|滴滴|自取|下单|打包|全套|一份|一套|带走|可议|偿分享|偿提供/.test(text)) return true
    if (/(?:接单|承接|包过|私聊|联系).{0,20}(?:代写|代考)|(?:代写|代考).{0,20}(?:接单|承接|包过|私聊|联系)/.test(text)) return true
    if (/(?:有偿|低价|打包|便宜)出[^。！？!?]{0,20}(?:复习|期末|课程)/.test(text)) return true
    if (/(?:免费|无偿|不收费|不收钱|白送)/.test(text)) return false
    return new RegExp(`${material}[^。！？!?]{0,35}(?:需要的.{0,4}(?:私|滴|dd)|私我(?:拿|领)|小窗拿|私聊下单|有偿自取)`).test(text) ||
        (priced && /(?:^|[，,。])出[^。！？!?]{1,30}(?:私|滴|dd|打包)/.test(text))
}

const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase()
export function containsCourseTerm(text: string, term: string): boolean {
    return !!term.trim() && normalize(text).includes(normalize(term))
}
export function postMatch(post: CampusPost, query: CourseQuery): 'both' | 'course' | 'teacher' | 'unconfirmed' {
    const course = containsCourseTerm(post.content, query.course)
    const teacher = containsCourseTerm(post.content, query.teacher)
    return course && teacher ? 'both' : course ? 'course' : teacher ? 'teacher' : 'unconfirmed'
}
export function mergePosts(previous: CampusPost[], incoming: CampusPost[]): CampusPost[] {
    const posts = new Map(previous.map(post => [`${post.holeId}:${post.floorId}`, post]))
    for (const post of incoming) posts.set(`${post.holeId}:${post.floorId}`, post)
    return [...posts.values()].sort((a, b) => b.timeCreated.localeCompare(a.timeCreated) || b.floorId - a.floorId)
}
export function reviewStatistics(reviews: CourseReviewItem[]) {
    const dimensions = ['总体', '课程风格', '工作量', '考核要求']
    return dimensions.map(label => {
        const buckets = [0, 0, 0, 0, 0]
        for (const review of reviews) {
            const match = review.rank.match(new RegExp(`${label} [^·]*?（([1-5])/5）`))
            if (match) buckets[Number(match[1]) - 1]++
        }
        const count = buckets.reduce((a, b) => a + b, 0)
        const average = count ? buckets.reduce((sum, value, index) => sum + value * (index + 1), 0) / count : null
        return {label, buckets, count, average}
    })
}
