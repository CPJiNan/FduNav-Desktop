import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerCoursePlanningHandlers} from '../src/main/course-planning.ts'
import {parseStudyPlan} from '../src/main/study-plan-parser.ts'
import type {AccountState, Result} from '../src/shared/accounts'
import type {PlanningState} from '../src/shared/course-planning'
import type {AppDatabase} from '../src/main/database'
import type {AccountService} from '../src/main/accounts'
import type {ResearchServices} from '../src/main/research'
import type {BusinessContext, RegisterBusinessHandler} from '../src/main/business-handlers'

const fixtureText = '课程代码\t课程名称\t学分\t修读状态\nCOMP100001\t待修课程\t3\t未修\nCOMP100002\t已修课程\t4\t已通过\nCOMP100003\t在修课程\t2\t在修'
function setup() {
    let account: AccountState = {username: 'student-a', lastLogin: 'session-a', status: 'signed-in', message: ''}
    const saved = new Map<string, PlanningState>()
    const handlers = new Map<string, (context: BusinessContext, input: unknown) => Result<unknown> | Promise<Result<unknown>>>()
    let read = async () => parseStudyPlan(fixtureText, 'pasted')
    const requests: {username: string; path: string}[] = []
    const db = {
        getMessagePreferences: () => ({identity: 'student', educationLevel: 'undergraduate'}),
        getCoursePlanning: (username: string) => structuredClone(saved.get(username) ?? {plan: null, selectedCodes: [], targetCredits: 20}),
        saveCoursePlanning: (username: string, state: PlanningState) => saved.set(username, structuredClone(state)),
    }
    const accounts = {getState: () => ({...account}), readStudyPlan: () => read()}
    const research = {
        settings: {get: () => ({campusMaxContentChars: 2000, httpTimeoutSeconds: 10})},
        campus: {get: async (username: string, path: string) => {
            requests.push({username, path})
            return Response.json({items: [{id: 7, name: '待修课程', code: 'COMP100001', department: '院系', credits: [3], review_count: 2, course_list: []}]})
        }},
    }
    registerCoursePlanningHandlers(db as unknown as AppDatabase, accounts as unknown as AccountService,
        research as unknown as ResearchServices, ((channel, handler) => handlers.set(channel, handler)) as RegisterBusinessHandler)
    return {
        call: async (name: string, input?: unknown) => handlers.get(`course-planning:${name}`)!({source: 'cli', window: null}, input),
        account: (value: Partial<AccountState>) => {account = {...account, ...value}},
        reader: (value: typeof read) => {read = value}, saved, requests,
    }
}

test('requires authentication and isolates imported plans by account', async () => {
    const app = setup()
    assert.equal((await app.call('import', fixtureText)).ok, true)
    app.account({username: 'student-b', lastLogin: 'session-b'})
    assert.deepEqual(await app.call('get'), {ok: true, data: {plan: null, selectedCodes: [], targetCredits: 20}})
    app.account({status: 'signed-out', username: null})
    for (const action of ['get', 'sync', 'import', 'selection', 'search-reviews', 'read-reviews']) assert.equal((await app.call(action, fixtureText)).ok, false)
    assert.equal(app.requests.length, 0)
})

test('validates selection and keeps existing data after rejected requests', async () => {
    const app = setup()
    await app.call('import', fixtureText)
    assert.equal((await app.call('selection', {selectedCodes: ['COMP100001', 'COMP100001'], targetCredits: 18})).ok, true)
    assert.deepEqual(app.saved.get('student-a')?.selectedCodes, ['COMP100001'])
    for (const selectedCodes of [['COMP100002'], ['COMP100003'], ['MISSING'], [3], 'COMP100001', null]) assert.equal((await app.call('selection', {selectedCodes, targetCredits: 20})).ok, false)
    for (const targetCredits of [0, 61, NaN, Infinity, '20', null]) assert.equal((await app.call('selection', {selectedCodes: [], targetCredits})).ok, false)
    for (const input of [undefined, [], null]) assert.equal((await app.call('selection', input)).ok, false)
    assert.equal(app.saved.get('student-a')?.targetCredits, 18)
})

test('failed sync and import retain the previous plan and shortlist', async () => {
    const app = setup()
    await app.call('import', fixtureText)
    await app.call('selection', {selectedCodes: ['COMP100001'], targetCredits: 15})
    const previous = structuredClone(app.saved.get('student-a'))
    app.reader(async () => {throw new Error('会话失效')})
    assert.equal((await app.call('sync')).ok, false)
    assert.equal((await app.call('import', '暂无数据')).ok, false)
    assert.deepEqual(app.saved.get('student-a'), previous)
})

test('sync reconciles completed courses and rejects results after account changes', async () => {
    const app = setup()
    await app.call('import', fixtureText)
    await app.call('selection', {selectedCodes: ['COMP100001'], targetCredits: 15})
    app.reader(async () => parseStudyPlan(fixtureText.replace('3\t未修', '3\t已通过'), 'pasted'))
    assert.equal((await app.call('sync')).ok, true)
    assert.deepEqual(app.saved.get('student-a')?.selectedCodes, [])
    app.reader(async () => {app.account({username: 'student-b', lastLogin: 'session-b'}); return parseStudyPlan(fixtureText, 'pasted')})
    assert.equal((await app.call('sync')).ok, false)
    assert.equal(app.saved.has('student-b'), false)
})

test('validates review inputs before requests and uses the current account', async () => {
    const app = setup()
    for (const query of [null, '', 'x'.repeat(201), 4]) assert.equal((await app.call('search-reviews', query)).ok, false)
    for (const input of [{groupId: -1}, {groupId: 7, offset: Infinity}, {groupId: '7'}, []]) assert.equal((await app.call('read-reviews', input)).ok, false)
    assert.equal(app.requests.length, 0)
    assert.equal((await app.call('search-reviews', 'COMP100001')).ok, true)
    assert.deepEqual(app.requests, [{username: 'student-a', path: '/v3/course_groups/search'}])
})
