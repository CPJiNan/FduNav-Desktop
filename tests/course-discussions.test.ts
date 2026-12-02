import {test} from 'node:test'
import assert from 'node:assert/strict'
import {CourseDiscussionService, type CourseModel} from '../src/main/course-discussions.ts'
import type {CampusResearchService} from '../src/main/campus-research'
import {isMaterialSale, type CampusPost} from '../src/shared/course-search.ts'

const query = {course: '数据结构', teacher: '张三'}
const post = (id: number, content: string, holeId = id): CampusPost => ({holeId, floorId: id, content,
    timeCreated: '2026-12-01', timeUpdated: null, truncated: false, redacted: false})
function fixture(model?: CourseModel) {
    const calls: {term: string; offset: number}[] = []
    let search = async (term: string, offset: number) => ({results: [post(1, '数据结构作业多吗？')], nextOffset: null as number | null})
    let context = async (holeId: number) => ({results: [post(holeId, '讨论课程体验')], nextOffset: null})
    const campus = {
        searchCourseReviews: async () => ({results: [{name: '数据结构', code: 'COMP100001', teachers: ['张三']}]}),
        searchPosts: async (_username: string, term: string, offset: number) => {
            calls.push({term, offset})
            const data = await search(term, offset)
            return {...data, rawCount: data.results.length}
        },
        readThread: async (_username: string, holeId: number) => context(holeId),
    }
    const service = new CourseDiscussionService(campus as unknown as CampusResearchService, undefined, model)
    return {service, calls, setSearch: (value: typeof search) => {search = value}, setContext: (value: typeof context) => {context = value}}
}
const aliases = JSON.stringify({courseAliases: ['数构'], teacherAliases: ['zs']})
const model: CourseModel = async messages => {
    const data = JSON.parse(messages[1].content)
    if (!data.posts) return aliases
    return JSON.stringify({decisions: data.posts.map((item: {index: number; text: string}) => ({index: item.index,
        label: item.text.includes('电影') ? 'unrelated' : item.text.includes('待确认') ? 'uncertain' : 'relevant', evidence: item.text}))})
}

test('sales rules remove explicit offers but keep questions about grades and study materials', () => {
    for (const text of ['出售数据结构复习资料，私聊', '出数构笔记，20元一份', '数据结构题库低价有偿', '有偿分享课程资料', '低价出张老师期末复习包', '转让数构教材',
        'lsy期末复习整理 5r，私我', '冷思阳笔记需要的dd', '出lsy期末，5米打包私', '有尝分享数据结构课件', '承接课程代写，私聊']) assert.equal(isMaterialSale(text), true, text)
    for (const text of ['求数构资料，有没有同学分享？', 'zs给分怎么样', '数构这门课要买教材吗？', '老师发的资料很有用', '不卖资料，只谈给分', '求老师往年真题', '老师给出复习资料', '出版社的教材内容清晰',
        '求冷思阳笔记，可以有偿', '冷思阳笔记免费分享，需要的私', '老师指定的教材50元，讲课很清楚', 'lsy给分5分，上课资料很好']) assert.equal(isMaterialSale(text), false, text)
})

test('expands course and teacher abbreviations, retains grading questions and excludes irrelevant content', async () => {
    const app = fixture(model)
    app.setSearch(async term => ({results: term === '数构' ? [post(2, '数构作业多吗')] : term === 'zs' ? [post(3, 'zs给分怎么样？'), post(4, 'zs看电影')]
        : [post(1, '数据结构作业多吗？'), post(5, '出售数据结构复习资料，私聊')], nextOffset: null}))
    const result = await app.service.search('student\0session', query, true, undefined, () => {})
    assert.deepEqual(new Set(app.calls.map(item => item.term)), new Set(['数据结构', 'COMP100001', '数构', '张三', 'zs']))
    assert.deepEqual(result.results.map(item => item.floorId).sort(), [1, 2, 3])
    assert.ok(result.results.every(item => item.relevance === 'relevant'))
    assert.equal(result.mode, 'llm')
    assert.equal(result.scanned, 5)
    assert.equal(result.excluded, 2)
})

test('never restores sales when model labels them relevant, including sales-thread replies', async () => {
    const app = fixture(model)
    app.setSearch(async () => ({results: [post(1, '数据结构多少钱？', 99), post(2, '出售数据结构笔记')], nextOffset: null}))
    app.setContext(async holeId => ({results: [post(99, '出售数据结构资料，30元一套', holeId)], nextOffset: null}))
    const result = await app.service.search('student\0session', query, true, undefined, () => {})
    assert.equal(result.results.length, 0)
    assert.equal(result.excluded, 2)
})

test('missing model gives explicit basic mode and still hides sales', async () => {
    const app = fixture()
    app.setSearch(async () => ({results: [post(1, '数据结构作业多吗？'), post(2, '出售数据结构资料')], nextOffset: null}))
    const result = await app.service.search('student\0session', query, true, undefined, () => {})
    assert.equal(result.mode, 'basic')
    assert.ok(result.warnings.some(warning => warning.includes('LLM')))
    assert.deepEqual(result.results.map(item => item.floorId), [1])
    assert.equal(result.results[0].relevance, 'uncertain')
})

test('invalid model decisions fall back honestly; fabricated evidence becomes uncertain', async () => {
    const invalid = fixture(async messages => JSON.parse(messages[1].content).posts ? '{"decisions":[]}' : aliases)
    const result = await invalid.service.search('student\0session', query, true, undefined, () => {})
    assert.equal(result.mode, 'basic')
    assert.ok(result.warnings.some(warning => warning.includes('智能筛选未完成')))
    const hallucinated = fixture(async messages => JSON.parse(messages[1].content).posts
        ? '{"decisions":[{"index":0,"label":"relevant","evidence":"原文没有的教师身份"}]}' : aliases)
    const uncertain = await hallucinated.service.search('student\0session', query, true, undefined, () => {})
    assert.equal(uncertain.results[0].relevance, 'uncertain')
})

test('context provides cross-floor evidence and only bounded context is read', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        if (!data.posts) return aliases
        assert.equal(data.contexts.length, 5)
        return JSON.stringify({decisions: data.posts.map((item: {index: number; holeId: number}) => ({index: item.index,
            label: item.holeId === 5 ? 'relevant' : 'uncertain', evidence: item.holeId === 5 ? '数构是张三授课' : ''}))})
    })
    app.setSearch(async () => ({results: [1, 2, 3, 4, 5].map(id => post(id, '他给分如何？')), nextOffset: null}))
    app.setContext(async holeId => ({results: [post(100, '数构是张三授课', holeId)], nextOffset: null}))
    const result = await app.service.search('student\0session', query, true, undefined, () => {})
    assert.equal(result.results.find(item => item.floorId === 5)?.relevance, 'relevant')
    assert.equal(result.results.filter(item => item.relevance === 'uncertain').length, 4)
})

test('cursor pagination deduplicates, binds account/session/query and retries failed searches', async () => {
    const app = fixture()
    app.setSearch(async (_term, offset) => ({results: offset ? [post(1, '数据结构作业多吗？'), post(2, '数据结构考试难吗？')] : [post(1, '数据结构作业多吗？')], nextOffset: offset ? null : 10}))
    const first = await app.service.search('student\0session', query, false, undefined, () => {})
    assert.ok(first.cursor)
    await assert.rejects(() => app.service.search('other\0session', query, false, first.cursor!, () => {}), /过期/)
    await assert.rejects(() => app.service.search('student\0new-session', query, false, first.cursor!, () => {}), /过期/)
    await assert.rejects(() => app.service.search('student\0session', {...query, course: '其他课'}, false, first.cursor!, () => {}), /过期/)
    app.setSearch(async () => {throw new Error('temporarily offline')})
    await assert.rejects(() => app.service.search('student\0session', query, false, first.cursor!, () => {}), /暂时无法/)
    app.setSearch(async () => ({results: [post(1, '数据结构作业多吗？'), post(2, '数据结构考试难吗？')], nextOffset: null}))
    const next = await app.service.search('student\0session', query, false, first.cursor!, () => {})
    assert.deepEqual(next.results.map(item => item.floorId), [2])
    assert.equal(next.scanned, 2)
    assert.equal(next.cursor, null)
})

test('account changes stop model and upstream stages without returning private results', async () => {
    let valid = true
    const app = fixture(async () => {valid = false; return aliases})
    await assert.rejects(() => app.service.search('student\0session', query, true, undefined, () => {if (!valid) throw new Error('账号已变更')}), /账号已变更/)
    assert.equal(app.calls.length, 0)
})

test('turning intelligent mode off never calls model', async () => {
    const app = fixture(async () => {throw new Error('must not run')})
    const result = await app.service.search('student\0session', query, false, undefined, () => {})
    assert.equal(result.mode, 'basic')
    assert.equal(result.warnings.length, 0)
    assert.deepEqual(result.terms, ['数据结构', '张三'])
})
