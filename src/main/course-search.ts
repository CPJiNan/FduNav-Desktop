import type {AccountService} from './accounts'
import type {ResearchServices} from './research'
import type {RegisterBusinessHandler} from './business-handlers'
import {CampusBudget, CampusResearchService} from './campus-research.ts'
import type {CourseGroupsPage, CourseSearchAPI} from '../shared/course-search'
import type {Result} from '../shared/accounts'
import type {LlmSettingsService} from './llm-settings'
import {CourseDiscussionService, type CourseModel} from './course-discussions.ts'
import {isMaterialSale, type DiscussionPage} from '../shared/course-search.ts'
import {CourseInsightService} from './course-insights.ts'
import type {CourseInsightReport} from '../shared/course-search'

export function registerCourseSearchHandlers(accounts: AccountService, research: ResearchServices, register: RegisterBusinessHandler,
                                             llm?: LlmSettingsService, model?: CourseModel) {
    const campus = new CampusResearchService(research.campus, () => ({
        // Detail browsing keeps the source text; chat continues using its own shorter excerpts.
        maxContentChars: 200_000,
        timeoutMs: research.settings.get({status: 'missing', loggedIn: false, email: null}).httpTimeoutSeconds * 1000,
    }))
    const discussions = new CourseDiscussionService(campus, llm, model)
    const insights = new CourseInsightService(campus, llm, model)
    const pendingInsights = new Map<string, {key: string; controller: AbortController; promise: Promise<CourseInsightReport>}>()
    const pendingDiscussions = new Map<string, Promise<DiscussionPage>>()
    function owner() {
        const account = accounts.getState()
        if (account.status !== 'signed-in' || !account.username) throw new Error('请先登录账号。')
        return {username: account.username, lastLogin: account.lastLogin}
    }
    function record(value: unknown): Record<string, unknown> {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('课程查询参数无效。')
        return value as Record<string, unknown>
    }
    function text(value: unknown, max: number, optional = false): string {
        if (value === undefined && optional) return ''
        if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error(`请输入有效查询词（不超过 ${max} 字）。`)
        return value.trim()
    }
    function integer(value: unknown, min: number): number {
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > 2_147_483_647) throw new Error('课程编号或分页参数无效。')
        return value
    }
    type SearchData<K extends keyof CourseSearchAPI> = Awaited<ReturnType<CourseSearchAPI[K]>> extends Result<infer T> ? T : never
    function handle<K extends keyof CourseSearchAPI>(name: K, work: (username: string, input: Record<string, unknown>) => Promise<SearchData<K>>) {
        register(`course-search:${name}`, async (_event, input) => {
            try {
                const account = owner()
                const data = await work(account.username, record(input))
                const current = owner()
                if (current.username !== account.username || current.lastLogin !== account.lastLogin) throw new Error('账号已变更，请重新查询。')
                return {ok: true, data}
            } catch (error) {return {ok: false, error: error instanceof Error ? error.message : '暂时无法读取旦挞内容，请重试。'}}
        })
    }
    handle('groups', async (username, input): Promise<CourseGroupsPage> => {
        const query = text(input.query, 200)
        const page = integer(input.page ?? 1, 1)
        const data = await campus.searchCourseReviews(username, query, 10, new CampusBudget(1), undefined, page)
        return {...data, page, nextPage: data.results.length === 10 ? page + 1 : null}
    })
    handle('insights', async (username, input) => {
        const query = {course: text(input.course, 200), teacher: text(input.teacher, 100, true)}
        const account = owner()
        const key = JSON.stringify([account, query])
        const ownerKey = `${username}\0${account.lastLogin}`
        const pending = pendingInsights.get(username)
        if (pending?.key === key) return pending.promise
        pending?.controller.abort()
        const controller = new AbortController()
        const promise = insights.generate(ownerKey, query, () => {
            const current = owner()
            if (current.username !== account.username || current.lastLogin !== account.lastLogin) throw new Error('账号已变更，请重新查询。')
        }, controller.signal).finally(() => {
            if (pendingInsights.get(username)?.key === key) pendingInsights.delete(username)
        })
        pendingInsights.set(username, {key, controller, promise})
        return promise
    })
    handle('reviews', async (username, input) => {
        const groupId = integer(input.groupId, 1), offset = integer(input.offset ?? 0, 0)
        const teacher = text(input.teacher, 100, true)
        return campus.readCourseReviews(username, groupId, offset, 20, new CampusBudget(1), undefined, {teacher, fullText: true, excludeSales: true})
    })
    handle('discussions', async (username, input) => {
        const query = {course: text(input.course, 200), teacher: text(input.teacher, 100, true)}
        if (typeof input.intelligent !== 'boolean') throw new Error('智能筛选参数无效。')
        const cursor = input.cursor === undefined ? undefined : text(input.cursor, 100)
        const account = owner()
        const key = JSON.stringify([account, query, input.intelligent, cursor])
        let promise = pendingDiscussions.get(key)
        if (!promise) {
            promise = discussions.search(`${username}\0${account.lastLogin}`, query, input.intelligent, cursor, () => {
                const current = owner()
                if (current.username !== account.username || current.lastLogin !== account.lastLogin) throw new Error('账号已变更，请重新查询。')
            }).finally(() => pendingDiscussions.delete(key))
            pendingDiscussions.set(key, promise)
        }
        return promise
    })
    handle('posts', async (username, input) => {
        const query = text(input.query, 200), offset = integer(input.offset ?? 0, 0)
        const page = await campus.searchPosts(username, query, offset, 20, new CampusBudget(1))
        return {...page, results: page.results.filter(post => !isMaterialSale(post.content))}
    })
    handle('thread', async (username, input) => {
        const holeId = integer(input.holeId, 1), offset = integer(input.offset ?? 0, 0)
        const page = await campus.readThread(username, holeId, offset, 20, new CampusBudget(1))
        return {...page, results: page.results.filter(post => !isMaterialSale(post.content))}
    })
}
