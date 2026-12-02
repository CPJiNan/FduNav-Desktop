import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {RegisterBusinessHandler} from './business-handlers'
import type {ResearchServices} from './research'
import {CampusBudget, CampusResearchService} from './campus-research.ts'
import {academicHomeUrl, type PlanningState, type StudyPlan} from '../shared/course-planning.ts'
import {parseStudyPlan} from './study-plan-parser.ts'

export function registerCoursePlanningHandlers(db: AppDatabase, accounts: AccountService,
                                               research: ResearchServices, register: RegisterBusinessHandler) {
    let syncing = false
    const campus = new CampusResearchService(research.campus, () => {
        const settings = research.settings.get({status: 'missing', loggedIn: false, email: null})
        return {maxContentChars: settings.campusMaxContentChars, timeoutMs: settings.httpTimeoutSeconds * 1000}
    })
    function owner() {
        const account = accounts.getState()
        if (account.status !== 'signed-in' || !account.username) throw new Error('请先登录账号。')
        return {username: account.username, session: account.lastLogin}
    }
    function checkOwner(expected: ReturnType<typeof owner>) {
        const current = owner()
        if (current.username !== expected.username || current.session !== expected.session) throw new Error('账号已变更，请重新打开选课规划。')
    }
    function errorResult(error: unknown) {
        return {ok: false as const, error: error instanceof Error ? error.message : '选课规划暂时不可用，请重试。'}
    }
    function savePlan(user: ReturnType<typeof owner>, plan: StudyPlan): PlanningState {
        checkOwner(user)
        const previous = db.getCoursePlanning(user.username)
        const selectable = new Set(plan.courses.filter(course => course.status !== 'passed' && course.status !== 'in-progress').map(course => course.code))
        const state = {...previous, plan, selectedCodes: previous.selectedCodes.filter(code => selectable.has(code))}
        db.saveCoursePlanning(user.username, state)
        return state
    }
    register('course-planning:get', () => {
        try {return {ok: true, data: db.getCoursePlanning(owner().username)}} catch (error) {return errorResult(error)}
    })
    register('course-planning:sync', async () => {
        if (syncing) return {ok: false, error: '正在同步培养方案，请稍候。'}
        syncing = true
        try {
            const user = owner()
            const preferences = db.getMessagePreferences()
            if (preferences.identity !== 'student' || preferences.educationLevel !== 'undergraduate') {
                throw new Error('教务培养方案同步目前支持本科生。其他培养方案可从学校页面复制课程表后粘贴导入。')
            }
            return {ok: true, data: savePlan(user, await accounts.readStudyPlan())}
        } catch (error) {return errorResult(error)} finally {syncing = false}
    })
    register('course-planning:import', (_event, input) => {
        try {
            if (syncing) throw new Error('请等待培养方案同步完成后再导入。')
            const user = owner()
            if (typeof input !== 'string' || !input.trim() || input.length > 1_000_000) throw new Error('请粘贴有效的培养方案课程表（不超过 100 万字符）。')
            return {ok: true, data: savePlan(user, parseStudyPlan(input, 'pasted'))}
        } catch (error) {return errorResult(error)}
    })
    register('course-planning:selection', (_event, input) => {
        try {
            const {username} = owner()
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('规划内容无效。')
            const {selectedCodes, targetCredits} = input as Record<string, unknown>
            if (!Array.isArray(selectedCodes) || selectedCodes.length > 300 || selectedCodes.some(code => typeof code !== 'string') ||
                typeof targetCredits !== 'number' || !Number.isFinite(targetCredits) || targetCredits < 1 || targetCredits > 60) throw new Error('目标学分须为 1–60，备选课程不超过 300 门。')
            const state = db.getCoursePlanning(username)
            const available = new Set(state.plan?.courses.filter(course => course.status !== 'passed' && course.status !== 'in-progress').map(course => course.code))
            if (selectedCodes.some(code => !available.has(code))) throw new Error('部分课程已通过、在修或不在当前方案中，请刷新后重试。')
            const next = {...state, selectedCodes: [...new Set(selectedCodes as string[])], targetCredits}
            db.saveCoursePlanning(username, next)
            return {ok: true, data: next}
        } catch (error) {return errorResult(error)}
    })
    register('course-planning:open-source', async event => {
        try {
            owner()
            await accounts.openPageWithBrowser(academicHomeUrl, event.window ?? undefined)
            return {ok: true, data: undefined}
        } catch (error) {return errorResult(error)}
    })
    register('course-planning:search-reviews', async (_event, query) => {
        try {
            const user = owner()
            if (typeof query !== 'string' || !query.trim() || query.length > 200) throw new Error('请输入课程名称或代码（不超过 200 字）。')
            const data = await campus.searchCourseReviews(user.username, query, 10, new CampusBudget(1))
            checkOwner(user)
            return {ok: true, data}
        } catch (error) {return errorResult(error)}
    })
    register('course-planning:read-reviews', async (_event, input) => {
        try {
            const user = owner()
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('课评请求无效。')
            const {groupId, offset = 0} = input as Record<string, unknown>
            if (typeof groupId !== 'number' || typeof offset !== 'number') throw new Error('课程组或分页无效。')
            const data = await campus.readCourseReviews(user.username, groupId, offset, 20, new CampusBudget(1))
            checkOwner(user)
            return {ok: true, data}
        } catch (error) {return errorResult(error)}
    })
}
