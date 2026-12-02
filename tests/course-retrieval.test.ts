import {test} from 'node:test'
import assert from 'node:assert/strict'
import {courseWorkers, discoverCoursePosts, matchesAlias, planCourseSearch, teacherInitials} from '../src/main/course-retrieval.ts'
import type {CampusResearchService} from '../src/main/campus-research'
import type {CourseGroupSummary} from '../src/shared/course-planning'
import type {CampusPost} from '../src/shared/course-search'

const query = {course: '数据结构', teacher: ''}
const group = {name: query.course, code: 'COMP100001', teachers: ['冷思阳', '张三', '李四', '王五']} as CourseGroupSummary
const signal = () => AbortSignal.timeout(5000)
const post = (id: number, content: string): CampusPost => ({holeId: id, floorId: id, content, timeCreated: '2026-12-01', timeUpdated: null, truncated: false, redacted: false})

test('retrieves every metadata teacher name and initials even when alias model is unavailable', async () => {
    const plan = await planCourseSearch(query, [group], async () => {throw new Error('offline')}, () => {}, signal())
    assert.equal(teacherInitials('冷思阳'), 'lsy')
    for (const name of group.teachers) {assert.ok(plan.terms.includes(name)); assert.ok(plan.terms.includes(teacherInitials(name)))}
    assert.ok(plan.warnings.length)
    assert.equal(matchesAlias('LSY老师的作业偏多', 'lsy'), true)
    assert.equal(matchesAlias('l.s.y老师的作业偏多', 'lsy'), true)
    assert.equal(matchesAlias('classyear里的lsyabc', 'lsy'), false)
})

test('teacher alias mappings are restricted to provided names and do not guess names from ambiguous initials', async () => {
    const plan = await planCourseSearch(query, [group], async () => JSON.stringify({courseAliases: ['数构'], teachers: [
        {name: '冷思阳', aliases: ['冷老师', 'lsy']}, {name: '李思远', aliases: ['lsy']},
    ]}), () => {}, signal())
    assert.ok(plan.teachers.find(teacher => teacher.name === '冷思阳')?.aliases.includes('冷老师'))
    assert.ok(!plan.teachers.some(teacher => teacher.name === '李思远'))
    assert.ok(plan.terms.includes('数构'))
})

test('automatically follows later pages and independently searches teacher-only initials without duplicate course metadata fetches', async () => {
    const calls: {term: string; offset: number}[] = []
    let active = 0, maximum = 0
    const campus = {searchPosts: async (_user: string, term: string, offset: number) => {
        calls.push({term, offset}); active++; maximum = Math.max(maximum, active)
        await new Promise<void>(resolve => setImmediate(resolve)); active--
        return term === 'lsy' ? {results: [post(99 + offset, offset ? 'lsy讲得清晰' : 'lsy给分松')], nextOffset: offset ? null : 50}
            : {results: [post(1, '出售数据结构资料，20元一套')], nextOffset: null}
    }}
    const result = await discoverCoursePosts(campus as unknown as CampusResearchService, 'student', query, [group], async () => '{"courseAliases":[],"teachers":[]}', () => {}, signal())
    assert.deepEqual(calls.filter(call => call.term === 'lsy').map(call => call.offset), [0, 50])
    assert.deepEqual(result.posts.map(post => post.holeId), [99, 149])
    assert.ok(maximum > 1 && maximum <= 6)
    assert.equal(result.warnings.length, 0)
})

test('reports remaining pages and partial keyword failures rather than claiming complete coverage', async () => {
    const campus = {searchPosts: async (_user: string, term: string, offset: number) => {
        if (term === '张三') throw new Error('offline')
        return {results: [post(offset, '讨论')], nextOffset: offset + 50}
    }}
    const result = await discoverCoursePosts(campus as unknown as CampusResearchService, 'student', query, [group], async () => '{"courseAliases":[],"teachers":[]}', () => {}, signal())
    assert.ok(result.warnings.some(warning => warning.includes('后续分页')))
    assert.ok(result.warnings.some(warning => warning.includes('检索失败')))
})

test('workers stop scheduling after failure and finish in-flight work before returning', async () => {
    let active = 0, started = 0
    await assert.rejects(() => courseWorkers([0, 1, 2, 3, 4], 2, async value => {
        started++; active++
        try {if (value === 0) throw new Error('stop'); await new Promise<void>(resolve => setImmediate(resolve))}
        finally {active--}
    }), /stop/)
    assert.equal(active, 0)
    assert.ok(started <= 2)
})
