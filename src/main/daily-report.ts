import {createHash} from 'node:crypto'
import type {AppDatabase} from './database'
import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import type {AccountService} from './accounts'
import type {registerCalendarHandlers} from './calendar'
import type {registerCampusCardHandlers} from './campus-card'
import type {registerLibraryHandlers} from './library'
import type {MailService} from './mail-service'
import type {registerNoticeHandlers} from './notices'
import type {registerPluginHandlers} from './plugins'
import type {registerTimetableHandlers} from './timetable'
import type {registerTodoHandlers} from './todos'
import type {registerWeatherHandlers} from './weather'
import type {LlmSettingsService} from './llm-settings'
import {awaitWithAbort} from './abortable'
import {selectMemories} from '../shared/memory'
import {completeLlm, type LlmUsage} from './llm-connection'
import type {Result} from '../shared/accounts'
import {calendarOccurrences, localToday, timeLabel} from '../shared/calendar'
import {dateAfter, validDate} from '../shared/timetable'
import {
    type Advice,
    type Citation,
    dailyEndDate,
    type DailyItem,
    type DailyReport,
    type DailySettings,
    type DailySource,
    dailySources,
    type DailyView,
    defaultDailySettings,
    mergeDailySources,
    mergeItems,
    parseExtraction
} from '../shared/daily-report'

interface DailyServices {
    timetable: ReturnType<typeof registerTimetableHandlers>
    calendar: Pick<ReturnType<typeof registerCalendarHandlers>, 'save' | 'syncExams'>
    todos: Pick<ReturnType<typeof registerTodoHandlers>, 'save' | 'refresh'>
    notices: Pick<ReturnType<typeof registerNoticeHandlers>, 'refresh' | 'detail'>
    mail: Pick<MailService, 'settingsRevision' | 'authorizedAccounts' | 'refreshInbox' | 'readForReport'>
    weather: ReturnType<typeof registerWeatherHandlers>
    card: ReturnType<typeof registerCampusCardHandlers>
    library: ReturnType<typeof registerLibraryHandlers>
    plugins: Pick<Awaited<ReturnType<typeof registerPluginHandlers>>, 'dailySources' | 'readDailyReport'>
}

interface Document {
    id: string;
    source: DailySource;
    group: string;
    citation: Citation;
    title: string;
    published: string;

    body(): Promise<string>
}

interface Extract {
    fingerprint: string;
    items: DailyItem[]
}

interface Catalog {
    source: DailySource;
    group: string;
    id: string;
    items: DailyItem[]
}

type SourceGroups = Map<DailySource, Map<string, string>>

interface Entry {
    state: 'ignored' | 'confirmed' | 'pending' | 'matched';
    target?: string
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const sourceLabels = new Map<string, string>(Object.entries(dailySources))
const problem = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'

function normalizedTitle(value: string) {
    return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function matchMailTodo(item: DailyItem, todos: DailyItem[]) {
    const title = normalizedTitle(item.title)
    const evidence = item.citations.map(c => normalizedTitle(c.evidence ?? ''))
    const compatible = todos.filter(row => (!item.date || row.date === item.date) &&
        (!item.time || !row.time || row.time === item.time))
    const exact = compatible.filter(row => normalizedTitle(row.title) === title)
    if (exact.length) return exact.length === 1 ? exact[0] : undefined
    const matches = compatible.filter(row => {
        const name = normalizedTitle(row.title)
        return title.endsWith(name) && evidence.some(text => text.includes(name))
    })
    return matches.length === 1 ? matches[0] : undefined
}

function publicationDay(value: string) {
    if (validDate(value)) return value
    const time = new Date(value)
    return Number.isFinite(time.getTime()) ? time.toLocaleDateString('sv-SE') : ''
}

export function registerDailyReport(db: AppDatabase, accounts: AccountService, llm: LlmSettingsService,
                                    register: RegisterBusinessHandler, services: DailyServices,
                                    complete: typeof completeLlm = completeLlm) {
    const {timetable, calendar, todos, notices, mail, plugins} = services
    const jobs = new Map<string, { controller: AbortController; progress: string }>()
    const settingsRevisions = new Map<string, number>()
    const owner = () => {
        const account = accounts.getState()
        if (account.status !== 'signed-in' || !account.username) throw new Error('请先登录校园账号。')
        return account.username
    }
    const settings = (user: string) => db.dailyRead<DailySettings>(user, 'settings', 'current') ?? defaultDailySettings
    const catalog = (user: string) => db.dailyRead<Catalog[]>(user, 'catalog', 'current') ?? []
    const state = (user: string, id: string) => db.dailyRead<Entry>(user, 'decision', id)?.state ?? 'pending'

    function unwrap(result: Result<unknown>) {
        if (!result.ok) throw new Error(result.error)
        return result.data
    }

    function sessionCheck(user: string, options: DailySettings) {
        const login = accounts.getState().lastLogin
        const wanted = settingsRevisions.get(user)
        const revision = options.sources.includes('mail') ? mail.settingsRevision(user) : undefined
        return () => {
            if (owner() !== user || accounts.getState().lastLogin !== login) throw new Error('账号已变化，请重新操作。')
            if (settingsRevisions.get(user) !== wanted || revision !== undefined && revision !== mail.settingsRevision(user)) {
                throw new Error('日报设置或邮箱授权已变化，请重试。')
            }
        }
    }

    async function sourceGroups(sources: readonly DailySource[], check: () => void, errors?: string[]) {
        const groups = new Map<DailySource, Map<string, string>>()
        for (const source of sources) {
            check()
            try {
                if (source === 'notices') {
                    groups.set(source, new Map(db.getSources().filter(s => s.enabled).map(s => [s.id, s.name])))
                } else if (source === 'mail') {
                    const list = await mail.authorizedAccounts(owner())
                    groups.set(source, new Map(list.map(a => ['mail:' + a.id, a.address])))
                } else if (source === 'plugins') {
                    groups.set(source, plugins.dailySources())
                }
            } catch (error) {
                errors?.push((sourceLabels.get(source) ?? source) + '  ' + problem(error))
            }
            check()
        }
        return groups
    }

    function permitted(docs: Catalog[], groups: SourceGroups) {
        return docs.filter(doc => groups.get(doc.source)?.has(doc.group))
    }

    function generationInputs(user: string) {
        const {dailyInstructions, dailyExtractPrompt, dailyGenerationPrompt} = llm.get()
        return {
            dailyExtractPrompt, dailyGenerationPrompt,
            profile: {
                preferences: db.getMessagePreferences(), instructions: dailyInstructions,
                memories: db.getMemoryEnabled(user) ? selectMemories(db.getMemories(user), '日报 课程 考试 作业 邮件 ' + dailyInstructions).map(m => m.text) : []
            }
        }
    }

    function scopeKey(options: DailySettings, groups: SourceGroups) {
        return hash([...options.sources].sort().map(source => {
            const selected = groups.get(source)
            return [source, selected ? [...selected].sort() : null]
        }))
    }

    function headline(d: Document): Catalog {
        return {
            id: d.id, source: d.source, group: d.group, items: [{
                id: d.id, title: d.title, kind: 'news', date: publicationDay(d.published),
                time: '', end: '', place: '', citations: [d.citation], candidateIds: []
            }]
        }
    }

    function formal(user: string, date: string, options: DailySettings): DailyItem[] {
        const last = dateAfter(date, 7), rows: DailyItem[] = []
        if (options.sources.includes('calendar')) {
            const prefs = db.getMessagePreferences()
            const timetable = prefs.identity === 'student' ? db.getTimetable(user, prefs.educationLevel === 'undergraduate' ? 'undergraduate' : 'postgraduate') : null
            for (const o of calendarOccurrences(timetable, db.getCalendarEvents(user), date, last)) rows.push({
                id: o.key,
                kind: 'event',
                title: o.title,
                date: o.date,
                time: o.allDay ? '' : timeLabel(o.startMinute),
                end: o.allDay ? '' : timeLabel(o.endMinute),
                place: o.location,
                allDay: o.allDay,
                event: o.event,
                course: !!o.course,
                candidateIds: [],
                citations: [{label: o.course ? '课表' : o.event?.exam ? '考试安排' : '日历'}]
            })
        }
        if (options.sources.includes('todos')) for (const t of db.getTodos(user)) {
            if (t.dueDate > last || (t.completed && t.dueDate && t.dueDate < date)) continue
            rows.push({
                id: t.id,
                kind: 'todo',
                title: t.title,
                date: t.dueDate,
                time: t.dueDate ? t.dueTime : '',
                end: '',
                place: '',
                citations: [{label: t.elearning ? 'eLearning' : '我的待办'}],
                candidateIds: [],
                todo: t
            })
        }
        return rows
    }

    function visible(items: DailyItem[], date: string) {
        const now = new Date()
        const minute = now.toTimeString().slice(0, 5)
        const expired = (i: DailyItem) => !!i.date && (dailyEndDate(i) < date ||
            (dailyEndDate(i) === date && !!(i.end || i.time) && (i.end || i.time) < minute))
        return items.filter(i => !(i.expiresAtDeadline && expired(i)) && !(i.kind === 'event' && i.end && expired(i))).filter(i => i.kind === 'news' ? (!i.date || i.date >= dateAfter(date, -6)) :
            (!i.date || i.date <= dateAfter(date, 7)) && !(i.kind === 'event' && i.date && dailyEndDate(i) < date))
    }

    function live(user: string, date: string, opts: DailySettings, docs: Catalog[],
                  decisions = new Map(db.dailyEntries<Entry>(user, 'decision')), matches?: Map<string, string>) {
        const rows = formal(user, date, opts)
        const existingTodos = rows.filter(row => row.todo)
        const pending: DailyItem[] = []
        for (const doc of docs.filter(d => opts.sources.includes(d.source))) {
            for (const item of doc.items) {
                const decision = decisions.get(item.id)
                if (decision?.state === 'ignored') continue
                if (decision?.state === 'confirmed' || decision?.state === 'matched') {
                    for (const row of rows.filter(r => (r.todo?.id ?? r.event?.id) === decision.target))
                        row.citations.push(...item.citations)
                    continue
                }
                if (doc.source === 'mail' && item.kind === 'todo' && existingTodos.length) {
                    const match = matchMailTodo(item, existingTodos)
                    if (match) {
                        match.citations.push(...item.citations)
                        matches?.set(item.id, match.id)
                        continue
                    }
                }
                pending.push(item)
            }
        }
        return mergeItems([...rows, ...visible(pending, date)])
    }

    function handle<T>(name: string, fn: (user: string, input: unknown, context: BusinessContext) => T | Promise<T>) {
        register('daily:' + name, async (context, input): Promise<Result<T>> => {
            try {
                return {ok: true, data: await fn(owner(), input, context)}
            } catch (e) {
                return {ok: false, error: problem(e)}
            }
        })
    }

    handle('settings', settings)
    handle('configure', (user, input) => {
        const value = input as { sources?: unknown; previousSources?: unknown } | null
        const list = value?.sources, previous = value?.previousSources
        const valid = (v: unknown): v is DailySource[] =>
            Array.isArray(v) && v.every((key: unknown) => typeof key === 'string' && sourceLabels.has(key))
        if (!valid(list) || (previous !== undefined && !valid(previous))) throw new Error('日报设置无效。')
        const current = settings(user)
        const next = {sources: previous ? mergeDailySources(previous, list, current.sources) : [...new Set(list)]}
        if (scopeKey(next, new Map()) === scopeKey(current, new Map())) return null
        jobs.get(user)?.controller.abort()
        db.dailyWrite(user, 'settings', 'current', next)
        settingsRevisions.set(user, (settingsRevisions.get(user) ?? 0) + 1)
        db.onAgendaChanged?.(user)
        return null
    })
    handle('view', async (user, input): Promise<DailyView> => {
        const date = input ?? localToday()
        if (!validDate(date)) throw new Error('日期无效。')
        const history = input != null
        const dates = db.dailyKeys(user, 'snapshot')
        if (history) return {
            report: db.dailyRead<DailyReport>(user, 'snapshot', date),
            dates,
            progress: '',
            ignored: []
        }
        const opts = settings(user)
        const check = sessionCheck(user, opts)
        if (!dates.includes(date) && !catalog(user).length) return {
            report: null,
            dates,
            progress: jobs.get(user)?.progress ?? '',
            ignored: []
        }
        const groups = await sourceGroups(opts.sources, check)
        check()
        const docs = permitted(catalog(user), groups)
        const decisions = new Map(db.dailyEntries<Entry>(user, 'decision'))
        const report = db.dailyRead<DailyReport>(user, 'snapshot', date)
        if (report) {
            const current = live(user, date, opts, docs, decisions)
            const sameScope = db.dailyRead<string>(user, 'scope', date) === hash([scopeKey(opts, groups), generationInputs(user)])
            if (!sameScope || JSON.stringify(current) !== JSON.stringify(report.items)) {
                report.overview = ''
                report.advice = []
            }
            if (!sameScope) {
                report.statuses = []
                report.aiError = ''
            }
            report.items = current
        }
        return {
            report, dates, progress: jobs.get(user)?.progress ?? '',
            ignored: docs.flatMap(d => d.items).filter(i => decisions.get(i.id)?.state === 'ignored')
        }
    })

    function candidates(docs: Catalog[], ids: unknown) {
        if (!Array.isArray(ids) || !ids.length || !ids.every(k => typeof k === 'string')) throw new Error('事项编号无效。')
        const wanted = new Set(ids)
        const found = docs.flatMap(d => d.items).filter(i => wanted.has(i.id))
        if (found.length !== wanted.size || wanted.size !== ids.length) throw new Error('事项已变化，请刷新。')
        return found
    }

    handle('decide', async (user, input) => {
        const v = input as { ids: string[]; state: string } | null
        if (!v || !['ignored', 'pending'].includes(v.state)) throw new Error('事项状态无效。')
        const opts = settings(user)
        const check = sessionCheck(user, opts)
        const groups = await sourceGroups(opts.sources, check)
        check()
        db.transaction(() => {
            for (const i of candidates(permitted(catalog(user), groups), v.ids)) {
                if (state(user, i.id) === 'confirmed') throw new Error('事项已经确认。')
                db.dailyWrite(user, 'decision', i.id, {state: v.state})
            }
        })
        db.onAgendaChanged?.(user)
        return null
    })
    handle('confirm', async (user, input) => {
        const v = input as { ids: string[]; kind?: string; draft?: unknown } | null
        const draft = v?.draft
        if (!v || (v.kind !== 'todo' && v.kind !== 'event') || !draft || typeof draft !== 'object' || ('id' in draft && draft.id)) {
            throw new Error('请重新选择待确认事项。')
        }
        const opts = settings(user)
        const check = sessionCheck(user, opts)
        const groups = await sourceGroups(opts.sources, check)
        check()
        db.transaction(() => {
            const docs = permitted(catalog(user), groups)
            const items = candidates(docs, v.ids)
            const formalSource = v.kind === 'todo' ? 'todos' : 'calendar'
            const options = opts.sources.includes(formalSource) ? opts : {
                ...opts,
                sources: [...opts.sources, formalSource] as DailySource[]
            }
            const rows = live(user, localToday(), options, docs)
            const selected = new Set(v.ids)
            if (!rows.some(row => row.kind === v.kind && row.candidateIds.length === selected.size &&
                row.candidateIds.every(id => selected.has(id)))) throw new Error('事项已变化，请刷新。')
            const target = (v.kind === 'todo' ? todos.save : calendar.save)(user, draft)
            for (const i of items) db.dailyWrite(user, 'decision', i.id, {state: 'confirmed', target: target.id})
        })
        return null
    })
    handle('cancel', user => {
        jobs.get(user)?.controller.abort();
        return null
    })
    handle('generate', async (user, _, context) => {
        if (jobs.has(user)) throw new Error('日报正在生成。')
        const job = {controller: new AbortController(), progress: '正在刷新来源'}
        const date = localToday(), last = dateAfter(date, -6), signal = job.controller.signal
        const options = settings(user)
        const session = sessionCheck(user, options)
        const changed = () => {
            try {
                session()
            } catch (error) {
                job.controller.abort(error)
            }
        }
        const check = () => {
            if (signal.aborted) throw signal.reason instanceof Error && signal.reason.name !== 'AbortError' ? signal.reason : new Error('已取消生成。')
            session()
            if (localToday() !== date) throw new Error('日期已变化，请重新生成。')
        }
        accounts.sessionEvents.on('change', changed)
        jobs.set(user, job)
        try {
            db.onAgendaChanged?.(user)
            const documents: Document[] = [], statuses: string[] = [],
                life: Record<string, unknown> = {}
            const inputs = generationInputs(user)
            const old = db.dailyRead<DailyReport>(user, 'snapshot', date)
            const previous = catalog(user)
            const activeGroups = await awaitWithAbort(sourceGroups(options.sources, check, statuses), signal)
            if (old && statuses.length) throw new Error('已保留上次日报。' + statuses.join(' '))
            const docs = new Map(previous.filter(d => activeGroups.get(d.source)?.has(d.group) ?? true).map(d => [d.id, d]))
            const extracts = new Map<string, Extract>()
            const checkpoints = new Set<string>()
            const initialCursors = new Map(db.dailyEntries<string>(user, 'cursor'))
            const since = (group: string) => initialCursors.get(group) ?? last
            const verifySources = async (sources: DailySource[]) => {
                const expected = new Map([...activeGroups].filter(([key]) => sources.includes(key)))
                const latest = await awaitWithAbort(sourceGroups([...expected.keys()], check), signal)
                check()
                for (const [key, initial] of expected) {
                    const current = latest.get(key)
                    if (!current || current.size !== initial.size || [...initial].some(([id, label]) => current.get(id) !== label)) {
                        job.controller.abort(new Error('日报来源授权已变化，请重新生成。'))
                        check()
                    }
                }
            }

            const source = async (label: string, work: () => Promise<void>, success = '已同步') => {
                check();
                job.progress = '正在刷新 ' + label
                try {
                    await awaitWithAbort(work(), signal)
                    check()
                    statuses.push(label + '  ' + success)
                } catch (e) {
                    check();
                    statuses.push(label + '  ' + problem(e))
                }
            }

            if (options.sources.includes('calendar')) {
                if (db.getMessagePreferences().identity === 'student') await source('课表', async () => {
                    unwrap(await timetable.refresh(context))
                })
                await source('考试安排', async () => {
                    unwrap(await calendar.syncExams())
                })
            }
            if (options.sources.includes('todos')) await source(dailySources.todos, async () => {
                unwrap(await todos.refresh(context))
            })
            if (options.sources.includes('notices')) await source(dailySources.notices, async () => {
                const list = await notices.refresh()
                check()
                const enabled = list.sources.filter(s => s.enabled && activeGroups.get('notices')?.has(s.id))
                for (const s of enabled) {
                    statuses.push(s.name + '  ' + (s.lastError ? s.lastError + '  缓存 ' + (s.updatedAt ?? '无') : '已同步'))
                    if (!s.lastError) checkpoints.add(s.id)
                }
                for (const n of list.items) {
                    const id = hash([n.sourceId, n.url])
                    if (!activeGroups.get('notices')?.has(n.sourceId) || (n.published < since(n.sourceId) && !docs.has(id))) continue
                    const ref = {sourceId: n.sourceId, url: n.url}
                    documents.push({
                        id,
                        source: 'notices',
                        group: n.sourceId,
                        title: n.title,
                        published: n.published,
                        citation: {label: n.sourceName, notice: ref},
                        body: async () => {
                            const d = await notices.detail(ref)
                            if (d.requiresLogin || !d.content.trim() || d.attachmentError) throw new Error(d.attachmentError || '原文暂不可读。')
                            return d.content
                        }
                    })
                }
            }, '来源列表已同步')
            const mailGroups = activeGroups.get('mail')
            if (mailGroups) {
                for (const [group, address] of mailGroups) await source(address, async () => {
                    for (let from = since(group); from <= date; from = dateAfter(from, 365)) {
                        const end = dateAfter(from, 364)
                        let cursor: string | null = null
                        const seen = new Set<string>()
                        do {
                            check()
                            const page = await mail.refreshInbox(user, cursor ? {cursor, limit: 10} : {
                                from, to: end < date ? end : date, account: group.slice(5), limit: 10
                            }, signal)
                            check()
                            for (const m of page.items) documents.push({
                                id: hash(m.id), source: 'mail', group, title: m.subject,
                                published: m.receivedAt ?? date,
                                citation: {label: address, mailId: m.id},
                                body: async () => {
                                    const {body, partial} = await mail.readForReport(user, m.id, signal)
                                    check()
                                    if (partial) statuses.push(m.subject + '  仅取得部分正文')
                                    return body
                                }
                            })
                            if (page.errors.length || (page.hasMore && !page.nextCursor) || (page.nextCursor && seen.has(page.nextCursor))) {
                                throw new Error('邮件列表不完整，稍后将重新同步。')
                            }
                            cursor = page.nextCursor
                            if (cursor) seen.add(cursor)
                        } while (cursor)
                    }
                    checkpoints.add(group)
                })
            }
            const pluginGroups = activeGroups.get('plugins')
            if (pluginGroups) {
                for (const [id, name] of pluginGroups) await source(name, async () => {
                    const value = await plugins.readDailyReport(id, user)
                    check()
                    const documentId = hash(['plugin', id])
                    if (typeof value !== 'string' || !value.trim()) {
                        docs.delete(documentId)
                        return
                    }
                    documents.push({
                        source: 'plugins', group: id, id: documentId, citation: {label: name},
                        published: date, title: name, body: async () => value
                    })
                })
            }
            for (const key of ['weather', 'card', 'library'] as const)
                if (options.sources.includes(key)) await source(dailySources[key], async () => {
                    life[dailySources[key]] = unwrap(await services[key].refresh(context))
                })
            check()
            const uniqueDocuments = [...new Map(documents.map(d => [d.id, d])).values()]
            const {profile, dailyExtractPrompt, dailyGenerationPrompt} = inputs
            const profileKey = hash(inputs)
            const checkProfile = () => {
                if (hash(generationInputs(user)) !== profileKey) {
                    job.controller.abort(new Error('日报资料、记忆或提示词已变化，请重新生成。'))
                    check()
                }
            }
            let summaryItems: DailyItem[] | undefined
            let overview = '', advice: Advice[] = [], aiError = ''
            try {
                const requestSignal = AbortSignal.any([signal, llm.getRequestSignal()])
                const connection = await awaitWithAbort(llm.getConnection(), requestSignal)
                try {
                    const onUsage = (usage: LlmUsage, elapsedMs: number) => {
                        try {
                            db.recordLlmUsage(user, null, connection.model, usage, elapsedMs)
                        } catch {
                            statuses.push('日报模型用量记录失败。')
                        }
                    }

                    const ask = async (prompt: string, data: unknown) => {
                        check()
                        checkProfile()
                        const raw = await awaitWithAbort(complete(connection, [{role: 'system', content: prompt}, {
                            role: 'user',
                            content: JSON.stringify({profile, data})
                        }], requestSignal, fetch, onUsage), requestSignal)
                        check()
                        return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) as unknown
                    }

                    for (const [index, d] of uniqueDocuments.entries()) {
                        check();
                        job.progress = '正在分析 ' + (index + 1) + '/' + uniqueDocuments.length + '  ' + d.title
                        try {
                            const fullText = await awaitWithAbort(d.body(), signal)
                            const body = fullText.slice(0, 24000)
                            if (body.length < fullText.length) statuses.push(d.title + '  已分析前 24000 字')
                            check()
                            const fingerprint = hash([d.title, d.published, d.citation, body, profile, dailyExtractPrompt, connection.model, connection.baseUrl])
                            let cached = db.dailyRead<Extract>(user, 'extract', d.id)
                            if (cached?.fingerprint !== fingerprint) {
                                await verifySources([d.source])
                                const parsed = parseExtraction(await ask(dailyExtractPrompt, {
                                    title: d.title,
                                    published: d.published,
                                    body
                                }), d.citation, body)
                                const items = parsed.map(i => {
                                    const id = hash([d.id, i.kind, i.title, i.date, i.time, i.end, i.place])
                                    return {
                                        ...i,
                                        id,
                                        date: i.kind === 'news' ? publicationDay(d.published) : i.date,
                                        candidateIds: i.kind === 'news' ? [] : [id]
                                    }
                                })
                                cached = {fingerprint, items: [...new Map(items.map(i => [i.id, i])).values()]}
                                extracts.set(d.id, cached)
                            }
                            docs.set(d.id, {id: d.id, source: d.source, group: d.group, items: cached.items})
                        } catch (e) {
                            check();
                            requestSignal.throwIfAborted()
                            checkpoints.delete(d.group)
                            if (!docs.has(d.id)) docs.set(d.id, headline(d))
                            statuses.push(d.title + '  ' + problem(e))
                        }
                    }
                    job.progress = '正在生成处理建议'
                    await verifySources(options.sources)
                    const items = live(user, date, options, permitted([...docs.values()], activeGroups))
                    const summary = await ask(dailyGenerationPrompt, {
                        date,
                        life,
                        items: items.map(({
                                              id,
                                              title,
                                              kind,
                                              date,
                                              time,
                                              end,
                                              place,
                                              sourceConflict,
                                              conflict,
                                              todo,
                                              citations
                                          }) => ({
                            id,
                            title,
                            kind,
                            date,
                            time,
                            end,
                            place,
                            sourceConflict,
                            conflict,
                            completed: todo?.completed,
                            sources: citations.map(c => c.label)
                        }))
                    }) as { overview?: unknown; advice?: (Advice | null)[] } | null
                    if (typeof summary?.overview !== 'string' || !Array.isArray(summary.advice)) throw new Error('综合建议格式无效。')
                    summaryItems = items
                    overview = summary.overview.replaceAll('·', ' ')
                    advice = summary.advice.filter((a): a is Advice => a !== null && typeof a.text === 'string' && typeof a.itemId === 'string' &&
                        (!a.itemId || items.some(i => i.id === a.itemId))).map(a => ({
                        ...a,
                        text: a.text.replaceAll('·', ' '),
                        action: typeof a.action === 'string' ? a.action.slice(0, 200) : ''
                    }))
                } finally {
                    connection.apiKey = ''
                }
            } catch (e) {
                check();
                aiError = problem(e);
                checkpoints.clear()
                if (old) throw new Error('已保留上次日报。' + aiError)
                for (const d of uniqueDocuments) if (!docs.has(d.id)) docs.set(d.id, headline(d))
            }
            await verifySources(options.sources)
            check()
            checkProfile()
            const entries = [...docs.values()]
            const matches = new Map<string, string>()
            const finalItems = live(user, date, options, permitted(entries, activeGroups), undefined, matches)
            if (summaryItems && JSON.stringify(summaryItems) !== JSON.stringify(finalItems)) {
                overview = ''
                advice = []
                aiError = '事项已变化，请重新生成处理建议。'
            }
            const report: DailyReport = {
                date,
                generated: new Date().toISOString(),
                items: finalItems,
                overview,
                advice,
                statuses,
                aiError
            }
            db.transaction(() => {
                for (const doc of previous) if (!docs.has(doc.id)) db.dailyDelete(user, 'extract', doc.id)
                for (const group of initialCursors.keys()) {
                    const allowed = activeGroups.get(group.startsWith('mail:') ? 'mail' : 'notices')
                    if (allowed && !allowed.has(group)) db.dailyDelete(user, 'cursor', group)
                }
                for (const [id, value] of extracts) db.dailyWrite(user, 'extract', id, value)
                for (const [id, target] of matches) db.dailyWrite(user, 'decision', id, {state: 'matched', target})
                db.dailyWrite(user, 'scope', date, hash([scopeKey(options, activeGroups), inputs]))
                db.dailyWrite(user, 'snapshot', date, report)
                db.dailyWrite(user, 'catalog', 'current', entries)
                for (const group of checkpoints) db.dailyWrite(user, 'cursor', group, date)
            })
            return null
        } finally {
            accounts.sessionEvents.off('change', changed)
            jobs.delete(user)
            db.onAgendaChanged?.(user)
        }
    })
}
