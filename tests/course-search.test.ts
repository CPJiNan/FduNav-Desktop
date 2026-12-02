import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerCourseSearchHandlers} from '../src/main/course-search.ts'
import {CampusBudget, CampusResearchService} from '../src/main/campus-research.ts'
import {containsCourseTerm, mergePosts, postMatch, reviewStatistics, type CampusPost} from '../src/shared/course-search.ts'
import type {AccountState, Result} from '../src/shared/accounts'
import type {AccountService} from '../src/main/accounts'
import type {ResearchServices} from '../src/main/research'
import type {BusinessContext, RegisterBusinessHandler} from '../src/main/business-handlers'
import type {CourseReviewItem} from '../src/shared/course-planning'

const floor = (id: number, content = '数据结构，张老师讲得清楚') => ({id, hole_id: 11, content, time_created: '2026-01-01T00:00:00Z', deleted: false})
const rawReview = (id: number) => ({id, content: '课程评价。'.repeat(400), title: `课评 ${id}`, rank: {overall: 4, content: 2, workload: 4, assessment: 3}})
const group = {id: 7, name: '数据结构', code: 'COMP100001', department: '院系', credits: [4], review_count: 26,
    course_list: [
        {id: 1, code: 'COMP100001', name: '数据结构', teachers: '李老师', year: 2026, semester: 1, review_list: Array.from({length: 25}, (_, index) => rawReview(index + 2))},
        {id: 2, code: 'COMP100001', name: '数据结构', teachers: '张 老师', year: 2024, semester: 3, review_list: [rawReview(1)]},
    ]}

function setup() {
    let account: AccountState = {username: 'student-a', lastLogin: 'session-a', status: 'signed-in', message: ''}
    const handlers = new Map<string, (context: BusinessContext, input: unknown) => Result<unknown> | Promise<Result<unknown>>>()
    const requests: {username: string; path: string; params: unknown}[] = []
    let response = async (path: string, params: Record<string, string | number> | undefined) => {
        if (path === '/floors/search') return Response.json(Array.from({length: Number(params?.size)}, (_, index) => floor(index + 1 + Number(params?.offset))))
        if (path === '/holes/11') return Response.json({id: 11, time_created: '2026-01-01', reply: 40})
        if (path === '/holes/11/floors') return Response.json([floor(1)])
        if (path === '/v3/course_groups/search') return Response.json({items: Array.from({length: 10}, (_, index) => ({...group, id: index + 1 + (Number(params?.page) - 1) * 10}))})
        return Response.json(group)
    }
    const research = {settings: {get: () => ({httpTimeoutSeconds: 10})}, campus: {get: async (username: string, path: string, params: Record<string, string | number> | undefined) => {
        requests.push({username, path, params})
        return response(path, params)
    }}}
    registerCourseSearchHandlers({getState: () => ({...account})} as unknown as AccountService,
        research as unknown as ResearchServices, ((name, handler) => handlers.set(name, handler)) as RegisterBusinessHandler)
    return {
        call: (name: string, input: unknown) => handlers.get(`course-search:${name}`)!({source: 'cli', window: null}, input), requests,
        account: (value: Partial<AccountState>) => {account = {...account, ...value}},
        respond: (value: typeof response) => {response = value},
    }
}

test('validates input and authentication before any network request', async () => {
    const app = setup()
    for (const input of [null, [], {}, {query: ''}, {query: 'x'.repeat(201)}, {query: '课程', page: -1}]) assert.equal((await app.call('groups', input)).ok, false)
    for (const input of [{groupId: -1}, {groupId: 7, offset: NaN}, {groupId: 7, teacher: null}, {groupId: 7, teacher: 'x'.repeat(101)}]) assert.equal((await app.call('reviews', input)).ok, false)
    assert.equal((await app.call('posts', {query: '课程', offset: '20'})).ok, false)
    assert.equal((await app.call('thread', {holeId: 0})).ok, false)
    assert.equal(app.requests.length, 0)
    app.account({status: 'signed-out', username: null})
    assert.equal((await app.call('posts', {query: '课程'})).ok, false)
    assert.equal(app.requests.length, 0)
})

test('paginates course group search and forum floors using separate upstream endpoints', async () => {
    const app = setup()
    const groups = await app.call('groups', {query: ' 数据结构 ', page: 2})
    assert.ok(groups.ok)
    if (groups.ok) {assert.equal((groups.data as {nextPage: number}).nextPage, 3)}
    const posts = await app.call('posts', {query: '张老师', offset: 20})
    assert.ok(posts.ok)
    if (posts.ok) assert.equal((posts.data as {nextOffset: number}).nextOffset, 40)
    assert.deepEqual(app.requests.map(item => [item.path, item.params]), [
        ['/v3/course_groups/search', {query: '数据结构', page: 2, page_size: 10}],
        ['/floors/search', {search: '张老师', offset: 20, size: 20}],
    ])
})

test('filters teachers before pagination and preserves detailed review bodies', async () => {
    const app = setup()
    const result = await app.call('reviews', {groupId: 7, offset: 0, teacher: '张老师'})
    assert.ok(result.ok)
    if (!result.ok) return
    const data = result.data as {results: CourseReviewItem[]; totalCount: number; nextOffset: number | null; availableTeachers: string[]}
    assert.equal(data.totalCount, 1)
    assert.equal(data.results[0].reviewId, 1)
    assert.equal(data.nextOffset, null)
    assert.equal(data.results[0].content.length, 2000)
    assert.equal(data.results[0].truncated, false)
    assert.deepEqual(data.availableTeachers, ['李老师', '张 老师'])
    const all = await app.call('reviews', {groupId: 7})
    assert.ok(all.ok)
    if (all.ok) assert.equal((all.data as {nextOffset: number}).nextOffset, 20)
})

test('one source can fail while another remains usable, and account changes reject stale data', async () => {
    const app = setup()
    app.respond(async path => path === '/floors/search' ? new Response('', {status: 429}) : Response.json({items: [group]}))
    const results = await Promise.all([app.call('groups', {query: '数据结构'}), app.call('posts', {query: '数据结构'})])
    assert.equal(results[0].ok, true)
    assert.equal(results[1].ok, false)
    app.respond(async () => {app.account({username: 'student-b', lastLogin: 'session-b'}); return Response.json({items: [group]})})
    assert.equal((await app.call('groups', {query: '课程'})).ok, false)
})

test('thread context preserves reply count and rejects mismatched holes', async () => {
    const app = setup()
    const result = await app.call('thread', {holeId: 11})
    assert.ok(result.ok)
    if (result.ok) assert.equal((result.data as {thread: {reply: number}}).thread.reply, 40)
    app.respond(async path => path.endsWith('/floors') ? Response.json([{...floor(2), hole_id: 12}]) : Response.json({id: 11, time_created: '2026-01-01', reply: 40}))
    assert.equal((await app.call('thread', {holeId: 11})).ok, false)
})

test('deduplicates shared search hits and distinguishes teacher-only evidence', () => {
    const post: CampusPost = {holeId: 11, floorId: 1, content: '数据结构 张老师', timeCreated: '2026-01-01', timeUpdated: null, redacted: false, truncated: false}
    const query = {course: '数据结构', teacher: '张老师'}
    assert.equal(mergePosts([post], [post]).length, 1)
    assert.equal(postMatch(post, query), 'both')
    assert.equal(postMatch({...post, content: '张老师其他课怎么样'}, query), 'teacher')
    assert.equal(postMatch({...post, content: '数据结构有作业吗'}, query), 'course')
    assert.equal(postMatch({...post, content: '无关'}, query), 'unconfirmed')
    assert.equal(containsCourseTerm('ＣＯＭＰ １００', 'comp100'), true)
    assert.equal(containsCourseTerm('任意内容', ''), false)
})

test('statistics exclude unrated samples separately for every dimension', () => {
    const reviews = [{rank: '总体 好评（4/5） · 工作量 较小（4/5）'}, {rank: '总体 差评（2/5）'}, {rank: ''}] as CourseReviewItem[]
    const stats = reviewStatistics(reviews)
    assert.equal(stats[0].count, 2)
    assert.equal(stats[0].average, 3)
    assert.deepEqual(stats[0].buckets, [0, 1, 0, 1, 0])
    assert.equal(stats[1].average, null)
    assert.equal(stats[2].count, 1)
})

test('insight review loading consumes the full group payload once instead of fetching it for every UI page', async () => {
    let requests = 0
    const service = new CampusResearchService({get: async () => {requests++; return Response.json(group)}} as any,
        () => ({maxContentChars: 200_000, timeoutMs: 1000}))
    const result = await service.readCourseReviews('student', 7, 0, 20, new CampusBudget(1), undefined, {all: true, fullText: true})
    assert.equal(result.results.length, 26)
    assert.equal(result.nextOffset, null)
    assert.equal(requests, 1)
})

test('course metadata retains teachers beyond twelve and thread pagination reuses validated metadata', async () => {
    const paths: string[] = []
    const many = {...group, course_list: Array.from({length: 20}, (_, index) => ({id: index + 1, teachers: `教师${index}`}))}
    const service = new CampusResearchService({get: async (_user: string, path: string) => {
        paths.push(path)
        if (path === '/v3/course_groups/search') return Response.json({items: [many]})
        if (path === '/holes/11') return Response.json({id: 11, time_created: '2026-01-01', reply: 40})
        return Response.json([floor(1)])
    }} as any, () => ({maxContentChars: 200_000, timeoutMs: 1000}))
    const groups = await service.searchCourseReviews('student', '数据结构', 10, new CampusBudget(1))
    assert.equal(groups.results[0].teachers.length, 20)
    const first = await service.readThread('student', 11, 0, 50, new CampusBudget(1))
    await service.readThread('student', 11, 50, 50, new CampusBudget(1), undefined, first.thread)
    assert.equal(paths.filter(path => path === '/holes/11').length, 1)
    assert.equal(paths.filter(path => path === '/holes/11/floors').length, 2)
    await assert.rejects(() => service.readThread('student', 12, 0, 50, new CampusBudget(1), undefined, first.thread), /不匹配/)
})
