import {test} from 'node:test'
import assert from 'node:assert/strict'
import {CourseInsightService} from '../src/main/course-insights.ts'
import type {CampusResearchService} from '../src/main/campus-research'
import type {CourseModel} from '../src/main/course-discussions'
import type {CampusPost} from '../src/shared/course-search'
import type {CourseReviewItem} from '../src/shared/course-planning'

const query = {course: '数据结构', teacher: ''}
const group = {id: 7, name: '数据结构', code: 'COMP100001', department: '计算机学院', teachers: ['张三', '李四']}
const floor = (id: number, content: string): CampusPost => ({holeId: 11, floorId: id, content, timeCreated: '2026-12-01', timeUpdated: null, redacted: false, truncated: false})
const review = (id: number, teachers: string, content: string): CourseReviewItem => ({courseGroupId: 7, courseId: 1, reviewId: id, courseCode: group.code, courseName: group.name,
    teachers, term: '2025秋', title: '', content, rank: '总体 好评（4/5）', helpful: 0, timeCreated: null, redacted: false, truncated: false})

function fixture(custom?: CourseModel) {
    const reads: {kind: string; offset: number}[] = []
    const modelCalls: Record<string, any>[] = []
    let thread = async (offset: number) => ({results: offset ? [floor(2, '张三给分偏严格，期末较难。')] : [floor(1, '数据结构张三给分比较宽松。')], nextOffset: offset ? null : 50})
    let reviews = async (offset: number) => ({results: offset ? [review(2, '李四', '李四上课节奏快。')] : [review(1, '张三', '张三会讲清概念，每周一次编程作业。')], nextOffset: offset ? null : 50})
    let foundGroups = [group]
    const campus = {
        searchCourseReviews: async () => ({results: foundGroups}),
        readCourseReviews: async (_username: string, _id: number, offset: number) => {reads.push({kind: 'review', offset}); return reviews(offset)},
        readThread: async (_username: string, _id: number, offset: number) => {reads.push({kind: 'thread', offset}); return thread(offset)},
        searchPosts: async () => ({results: [floor(1, '搜索片段无评价')], nextOffset: null}),
    }
    const model: CourseModel = async (messages, signal) => {
        const data = JSON.parse(messages[1].content)
        modelCalls.push(data)
        if (data.stage === 'aliases') return '{"courseAliases":[],"teachers":[]}'
        if (data.stage === 'extract') {
            const result = custom ? JSON.parse(await custom(messages, signal)) : {observations: data.parts.filter((part: {text: string}) => !part.text.includes('？')).map((part: {partId: string; teacher: string; text: string}) => ({
            partId: part.partId, teacher: part.teacher || '张三', dimension: part.text.includes('给分') ? 'grading' : 'teaching', description: part.text,
            quote: part.text.trim(), kind: 'experience',
            }))}
            return JSON.stringify({decisions: data.parts.map((part: any) => ({partId: part.partId, label: 'discussion'})), threadDecisions: data.threads.map((thread: any) => ({holeId: thread.holeId, label: 'discussion'})), ...result})
        }
        if (custom) return custom(messages, signal)
        const cards = new Map<string, any>()
        for (const observation of data.observations) {
            const key = `${observation.entity}:${observation.teacher}`
            const card = cards.get(key) ?? {entity: observation.entity, teacher: observation.teacher, findings: []}
            const finding = card.findings.find((item: {dimension: string}) => item.dimension === observation.dimension)
            if (finding) {finding.evidenceIds.push(observation.id); finding.disputed = true; finding.text = '给分反馈有分歧：有宽松和严格的不同经历。'}
            else card.findings.push({dimension: observation.dimension, text: observation.description, evidenceIds: [observation.id], disputed: false})
            cards.set(key, card)
        }
        return JSON.stringify({cards: [...cards.values()]})
    }
    const service = new CourseInsightService(campus as unknown as CampusResearchService, undefined, model)
    return {service, reads, modelCalls, setThread: (value: typeof thread) => {thread = value}, setReviews: (value: typeof reviews) => {reviews = value}, groups: (value: typeof foundGroups) => {foundGroups = value},
        campus}
}

test('automatically reads all returned thread and review pages before extracting; keeps teachers separate and conflicts', async () => {
    const app = fixture()
    const report = await app.service.generate('student\0session', query, () => {})
    assert.deepEqual(app.reads.filter(read => read.kind === 'review'), [{kind: 'review', offset: 0}, {kind: 'review', offset: 50}])
    assert.deepEqual(app.reads.filter(read => read.kind === 'thread'), [{kind: 'thread', offset: 0}, {kind: 'thread', offset: 50}])
    assert.equal(report.coverage.completeThreads, 1)
    assert.equal(report.coverage.floors, 2)
    assert.equal(report.coverage.reviews, 2)
    assert.equal(report.coverage.analyzedSources, 4)
    assert.equal(report.cards.length, 2)
    const zhang = report.cards.find(card => card.teacher === '张三')!
    assert.ok(zhang.findings.find(finding => finding.dimension === 'grading')?.disputed)
    assert.equal(zhang.rating?.average, 4)
    assert.equal(zhang.rating?.count, 1)
    assert.ok(report.evidence.every(item => !item.quote.includes('搜索片段')))
})

test('sends every segment of long source bodies to extraction, not just search excerpts', async () => {
    const app = fixture()
    const body = '长正文内容。'.repeat(1800) + '最后一段：张三考核使用开卷考试。'
    app.setThread(async () => ({results: [floor(1, body)], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    const parts = app.modelCalls.filter(call => call.stage === 'extract').flatMap(call => call.parts).filter((part: any) => part.sourceId === 'C11:1')
    assert.equal(parts.map((part: any) => part.text).join(''), body)
    assert.equal(report.coverage.completeThreads, 1)
})

test('does not turn a question into an experience even if the model omits its question mark', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        assert.equal(data.stage, 'extract')
        return JSON.stringify({observations: data.parts.map((part: any) => ({partId: part.partId, teacher: '张三', dimension: 'grading', description: '给分好', quote: '给分好', kind: 'experience'}))})
    })
    app.setThread(async () => ({results: [floor(1, '张三给分好吗？')], nextOffset: null}))
    app.setReviews(async () => ({results: [], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.evidence.length, 0)
    assert.equal(report.cards.length, 0)
})

test('rejects fabricated quotes and a different teacher whose identity is not in the sources', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        return JSON.stringify({observations: data.parts.map((part: any) => ({partId: part.partId, teacher: '不存在的教师', dimension: 'grading', description: '绝对高分', quote: '原文不存在这句话', kind: 'experience'}))})
    })
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.evidence.length, 0)
    assert.ok(report.cards.every(card => card.findings.length === 0 && card.rating?.average === 4))
    assert.ok(report.cards.every(card => card.teacher !== '不存在的教师'))
})

test('keeps actual structured ratings when no written assessment can be extracted', async () => {
    const app = fixture(async () => '{"observations":[]}')
    app.setThread(async () => ({results: [], nextOffset: null}))
    app.setReviews(async () => ({results: [review(1, '张三', '')], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.cards.length, 1)
    assert.deepEqual(report.cards[0].rating, {average: 4, count: 1})
    assert.deepEqual(report.cards[0].findings, [])
    assert.equal(app.modelCalls.filter(call => call.stage === 'synthesize').length, 0)
})

test('sales reviews cannot supply structured scores or model input', async () => {
    const app = fixture()
    app.setReviews(async () => ({results: [review(1, '李四', '出售数据结构笔记，20元一份')], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.coverage.reviews, 0)
    assert.ok(report.cards.every(card => card.rating === null))
    assert.ok(app.modelCalls.filter(call => call.stage === 'extract').every(call => call.parts.every((part: any) => !part.sourceId.startsWith('D'))))
})

test('cross-teacher or invented citations cannot produce summary cards', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        if (data.stage === 'extract') return JSON.stringify({observations: [{partId: data.parts.find((part: any) => part.text.includes('讲清概念')).partId, teacher: '张三', dimension: 'teaching', description: '概念清楚', quote: '讲清概念', kind: 'experience'}]})
        return JSON.stringify({cards: [{entity: data.observations[0].entity, teacher: '李四', findings: [{dimension: 'teaching', text: '上课很好', evidenceIds: [data.observations[0].id], disputed: false}]}]})
    })
    await assert.rejects(() => app.service.generate('student\0session', query, () => {}), /可核对的引用/)
})

test('partial thread failures are disclosed and no unread floor appears in the evidence', async () => {
    const app = fixture()
    app.setThread(async offset => {if (offset) throw new Error('offline'); return {results: [floor(1, '数据结构张三给分比较宽松。')], nextOffset: 50}})
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.coverage.completeThreads, 0)
    assert.ok(report.warnings.some(warning => warning.includes('未能读到末尾')))
    assert.ok(!report.evidence.some(item => item.sourceId === 'C11:2'))
})

test('sales threads are excluded and cannot contribute quotations or ratings', async () => {
    const app = fixture()
    app.setThread(async () => ({results: [floor(1, '出售数据结构资料，20元一份'), floor(2, '这资料给分很高')], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.coverage.floors, 0)
    assert.ok(report.evidence.every(item => item.sourceId.startsWith('D')))
})

test('requires LLM rather than silently showing raw posts as a generated report', async () => {
    const app = fixture()
    const service = new CourseInsightService(app.campus as unknown as CampusResearchService)
    await assert.rejects(() => service.generate('student\0session', query, () => {}), /LLM/)
    assert.equal(app.reads.length, 0)
})

test('account changes and cancellation prevent report publication and further model calls', async () => {
    let valid = true
    const app = fixture(async () => {valid = false; return '{"observations":[]}'})
    await assert.rejects(() => app.service.generate('student\0session', query, () => {if (!valid) throw new Error('账号已变更')}), /账号已变更/)
    const controller = new AbortController()
    controller.abort()
    const cancelled = fixture()
    await assert.rejects(() => cancelled.service.generate('student\0session', query, () => {}, controller.signal))
    assert.equal(cancelled.reads.length, 0)
})

test('resolves lsy-only experiences and pronouns using adjacent course context without requiring repeated full names', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        if (data.stage === 'extract') {
            assert.ok(data.teacherIdentities.find((teacher: any) => teacher.name === '冷思阳')?.aliases.includes('lsy'))
            const reply = data.parts.find((part: any) => part.text.includes('他给分比较宽松'))
            assert.ok(reply.context.includes('lsy这位老师'))
            return JSON.stringify({observations: [{partId: reply.partId, teacher: '冷思阳', scope: 'course', dimension: 'grading', description: '给分比较宽松', quote: '他给分比较宽松', kind: 'experience'}]})
        }
        const observation = data.observations[0]
        return JSON.stringify({cards: [{entity: observation.entity, teacher: observation.teacher, findings: [{dimension: observation.dimension, text: '有同学反馈给分较宽松。', evidenceIds: [observation.id]}]}]})
    })
    app.groups([{...group, teachers: ['冷思阳']}])
    app.setReviews(async () => ({results: [], nextOffset: null}))
    app.setThread(async () => ({results: [floor(1, '数据结构选课讨论'), floor(2, 'lsy这位老师怎么样'), floor(3, '他给分比较宽松')], nextOffset: null}))
    const report = await app.service.generate('student\0session', {...query, teacher: '冷思阳'}, () => {})
    assert.equal(report.evidence[0].teacher, '冷思阳')
    assert.equal(report.cards[0].teacher, '冷思阳')
    assert.ok(!report.cards[0].course.includes('课程未明确'))
})

test('ambiguous initials cannot silently assign a teacher while teacher-only experiences keep their scope', async () => {
    for (const ambiguous of [false, true]) {
        const app = fixture(async messages => {
            const data = JSON.parse(messages[1].content)
            if (data.stage === 'extract') return JSON.stringify({observations: [{partId: data.parts[0].partId, teacher: '冷思阳', scope: 'teacher', dimension: 'teaching', description: '讲课清楚', quote: 'lsy讲课清楚', kind: 'experience'}]})
            const observation = data.observations[0]
            return JSON.stringify({cards: [{entity: observation.entity, teacher: observation.teacher, findings: [{dimension: 'teaching', text: '有同学反馈讲课清楚。', evidenceIds: [observation.id]}]}]})
        })
        app.groups([{...group, teachers: ambiguous ? ['冷思阳', '李思远'] : ['冷思阳']}])
        app.setReviews(async () => ({results: [], nextOffset: null}))
        app.setThread(async () => ({results: [floor(1, 'lsy讲课清楚')], nextOffset: null}))
        const report = await app.service.generate('student\0session', query, () => {})
        assert.equal(report.evidence[0].teacher, ambiguous ? '' : '冷思阳')
        if (!ambiguous) assert.ok(report.cards[0].course.includes('课程未明确'))
    }
})

test('semantic sale verdict on a root removes all its replies even across concurrent extraction batches', async () => {
    let active = 0, maximum = 0
    const root = '数据结构资料小店开张，好评如潮，点我头像拿复习包'
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        assert.equal(data.stage, 'extract')
        active++; maximum = Math.max(maximum, active)
        await new Promise<void>(resolve => setImmediate(resolve)); active--
        const first = data.parts.some((part: any) => part.text === root)
        return JSON.stringify({
            threadDecisions: data.threads.map((thread: any) => ({holeId: thread.holeId, label: first ? 'sale' : 'discussion', quote: first ? root : ''})),
            observations: data.parts.filter((part: any) => part.text !== root).map((part: any) => ({partId: part.partId, teacher: '张三', dimension: 'grading', description: '给分很稳', quote: '给分很稳', kind: 'experience'})),
        })
    })
    app.setReviews(async () => ({results: [], nextOffset: null}))
    app.setThread(async () => ({results: [floor(1, root), ...Array.from({length: 90}, (_, index) => floor(index + 2, '张三给分很稳，'.repeat(80)))], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.ok(maximum > 1 && maximum <= 3)
    assert.equal(report.evidence.length, 0)
    assert.equal(report.cards.length, 0)
    assert.equal(report.coverage.analyzedSources, 0)
})

test('sale comments classified by model cannot contribute review scores and missing filter decisions fail closed', async () => {
    const app = fixture(async messages => {
        const data = JSON.parse(messages[1].content)
        return JSON.stringify({observations: [], decisions: data.parts.map((part: any) => ({partId: part.partId, label: 'sale', quote: part.text.trim()}))})
    })
    app.setThread(async () => ({results: [], nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    assert.equal(report.cards.length, 0)
    const incomplete = fixture(async () => '{"observations":[],"decisions":[]}')
    await assert.rejects(() => incomplete.service.generate('student\0session', query, () => {}), /筛选不完整/)
})

test('short comments use packed extraction batches rather than one model round per six comments', async () => {
    const app = fixture(async () => '{"observations":[]}')
    app.setReviews(async () => ({results: [], nextOffset: null}))
    app.setThread(async () => ({results: Array.from({length: 120}, (_, index) => floor(index + 1, '数据结构张三讲课清楚。')), nextOffset: null}))
    const report = await app.service.generate('student\0session', query, () => {})
    const calls = app.modelCalls.filter(call => call.stage === 'extract')
    assert.equal(calls.length, 3) // Previously 120 / 6 = 20 sequential model requests.
    assert.equal(calls.flatMap(call => call.parts).length, 120)
    assert.equal(report.coverage.analyzedSources, 120)
})

test('discovers initials from full reviews when course search metadata omits teachers', async () => {
    const app = fixture(async () => '{"observations":[]}')
    app.groups([{...group, teachers: []}])
    app.setReviews(async () => ({results: [review(1, '冷思阳', '讲课清楚')], nextOffset: null}))
    const terms: string[] = []
    app.campus.searchPosts = async (_user?: string, term?: string) => {
        terms.push(term!)
        return {results: [], nextOffset: null}
    }
    const report = await app.service.generate('student\0session', {...query, teacher: 'lsy'}, () => {})
    assert.ok(terms.includes('冷思阳'))
    assert.ok(terms.includes('lsy'))
    assert.equal(report.cards[0].teacher, '冷思阳')
    assert.equal(report.cards[0].rating?.count, 1)
})
