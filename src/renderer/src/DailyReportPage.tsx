import {useCallback, useEffect, useRef, useState} from 'react'
import {
    type DailyItem,
    type DailySettings,
    type DailySource,
    dailySources,
    type DailyView
} from '../../shared/daily-report'
import {type CalendarEventInput, localToday} from '../../shared/calendar'
import type {MailItem} from '../../shared/mail'
import type {TodoInput} from '../../shared/todos'
import type {Result} from '../../shared/accounts'
import {TodoDialog} from './TodoDialog'
import {CalendarEventDialog} from './CalendarEventDialog'
import './styles/daily-report.css'

function unwrap<T>(r: Result<T> | undefined): T {
    if (!r) throw new Error('请在桌面应用中打开日报。')
    if (!r.ok) throw new Error(r.error)
    return r.data
}

const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'

export function DailySettingsPanel() {
    const [value, set] = useState<DailySettings | null>(null), [status, feedback] = useState('')
    useEffect(() => {
        let active = true
        void (async () => {
            try {
                const result = unwrap(await window.dailyReport?.settings());
                if (active) set(result)
            } catch (e) {
                if (active) feedback(message(e))
            }
        })()
        return () => {
            active = false
        }
    }, [])
    return <section className="daily-settings"><h2>日报设置</h2>{value && <form onSubmit={async e => {
        e.preventDefault()
        try {
            unwrap(await window.dailyReport?.configure(value));
            feedback('已保存日报设置')
        } catch (err) {
            feedback(message(err))
        }
    }}>
        <fieldset>
            <legend>参与日报分析的来源</legend>
            {(Object.keys(dailySources) as DailySource[]).map(k =>
                <label key={k}><input type="checkbox" checked={value.sources.includes(k)} onChange={e => {
                    feedback('');
                    set({
                        ...value,
                        sources: e.target.checked ? [...value.sources, k] : value.sources.filter(v => v !== k)
                    })
                }}/>{dailySources[k]}</label>)}</fieldset>
        <label>日报生成要求<textarea rows={4} value={value.instructions} maxLength={2000}
                                     onChange={e => {
                                         feedback('');
                                         set({...value, instructions: e.target.value})
                                     }}/></label>
        <button className="primary-button">保存</button>
    </form>}{status && <p role="status">{status}</p>}</section>
}

const filters = ['全部', '日程', '待办', '待确认', '已完成'] as const
type Filter = typeof filters[number]

function matches(i: DailyItem, f: Filter) {
    if (f === '已完成') return !!i.todo?.completed
    return !i.todo?.completed && (f === '全部' || (f === '日程' && i.kind === 'event') || (f === '待办' && i.kind === 'todo') || (f === '待确认' && !!i.candidateIds.length))
}

function timeText(i: DailyItem) {
    if (i.allDay) return '全天'
    if (!i.time) return i.date ? '仅确定日期' : '时间未定'
    return i.kind === 'todo' ? i.time + ' 前' : [i.time, i.end].filter(Boolean).join('–')
}

export function DailyReportPage({onSettings, onMail}: { onSettings: () => void; onMail: (m: MailItem) => void }) {
    const [history, setHistory] = useState(''), [view, setView] = useState<DailyView | null>(null)
    const [error, setError] = useState(''), [working, setWorking] = useState(false), [filter, setFilter] = useState<Filter>('全部')
    const [showIgnored, setIgnored] = useState(false), [saving, setSaving] = useState(false), [dialogError, setDialogError] = useState('')
    const [draft, setDraft] = useState<TodoInput | null>(null), [event, setEvent] = useState<CalendarEventInput | null>(null)
    const [selected, select] = useState<DailyItem | null>(null)
    const request = useRef(0), api = window.dailyReport
    const reload = useCallback(async () => {
        const seq = ++request.current
        try {
            const next = unwrap(await api?.view(history || undefined));
            if (seq === request.current) setView(next)
        } catch (e) {
            if (seq === request.current) setError(message(e))
        }
    }, [api, history])
    useEffect(() => {
        void reload()
        const timer = window.setInterval(() => {
            if (!document.hidden && !history) void reload()
        }, working || view?.progress ? 800 : 60000)
        const unsubscribe = !history ? api?.onChanged(reload) : undefined
        window.addEventListener('focus', reload)
        return () => {
            unsubscribe?.();
            request.current++;
            clearInterval(timer);
            window.removeEventListener('focus', reload)
        }
    }, [reload, history, working, !!view?.progress])
    const report = view?.report, today = report?.date ?? localToday(), items = report?.items ?? [],
        busy = working || !!view?.progress
    const todayItems = items.filter(i => i.kind !== 'news' && (!i.date || i.date <= today))
    const future = items.filter(i => i.kind !== 'news' && i.date > today)
    const news = items.filter(i => i.kind === 'news')

    async function act(fn: () => Promise<void>) {
        setError('')
        try {
            await fn();
            await reload()
        } catch (e) {
            setError(message(e))
        }
    }

    async function generate() {
        setWorking(true)
        try {
            await act(async () => {
                unwrap(await api?.generate())
            })
        } finally {
            setWorking(false)
        }
    }

    function edit(i: DailyItem) {
        select(i);
        setDialogError('')
        if (i.kind === 'todo') setDraft(i.todo ?? {
            title: i.title, notes: i.citations.map(c => c.evidence).filter(Boolean).join('\n'),
            dueDate: i.date, dueTime: i.time, completed: false, reminderMinutes: -1
        })
        else setEvent(i.event ?? {
            title: i.title,
            startDate: i.date,
            endDate: i.date,
            startTime: i.time,
            endTime: i.end,
            allDay: i.allDay ?? false,
            location: i.place,
            notes: i.citations.map(c => c.evidence).filter(Boolean).join('\n'),
            reminderMinutes: -1
        })
    }

    const close = () => {
        setEvent(null);
        setDraft(null);
        select(null);
        void reload()
    }
    const decide = (i: DailyItem, state: 'pending' | 'ignored') => act(async () => {
        unwrap(await api?.decide({ids: i.candidateIds, state}))
    })
    const related = (id: string) => document.getElementById('daily-' + id)?.scrollIntoView({block: 'center'})

    function row(i: DailyItem) {
        const pending = !!i.candidateIds.length, overdue = i.kind === 'todo' && !i.todo?.completed && i.date &&
            (i.date < today || (i.date === today && i.time && i.time < (history ? new Date(report!.generated) : new Date()).toTimeString().slice(0, 5)))
        return <article className="daily-row" key={i.id} id={'daily-' + i.id}>
            {i.kind !== 'news' &&
                <div className="daily-time">{i.date && i.date < today && <div>{i.date}</div>}{timeText(i)}</div>}
            <div>
                <div className="daily-line">{i.todo &&
                    <input type="checkbox" checked={i.todo.completed} disabled={!!history}
                           aria-label={'完成 ' + i.title} onChange={e => {
                        const completed = e.target.checked;
                        void act(async () => {
                            unwrap(await window.todos?.save({...i.todo!, completed}))
                        })
                    }}/>}
                    <strong>{i.title}</strong>{pending && <b>待确认</b>}{overdue && <b>逾期</b>}{i.conflict &&
                        <b>时间冲突</b>}{i.sourceConflict && <b>来源时间不同，请核对</b>}</div>
                <div
                    className="daily-line">{i.kind === 'event' ? '日程' : i.kind === 'todo' ? '待办' : '动态'} {i.place} {[...new Set(i.citations.map(c => c.label))].join('  ')}</div>
                {(i.conflict || overdue || i.date === today && i.kind === 'todo') && report?.advice.find(a => a.itemId === i.id)?.text}
                {i.citations.some(c => c.evidence) && <details>
                    <summary>查看依据</summary>
                    {i.citations.filter(c => c.evidence).map((c, n) => <blockquote key={n}>{c.evidence}</blockquote>)}
                </details>}
                <div className="daily-actions">{i.citations.map((c, n) => c.notice || c.mailId ?
                    <button key={n} onClick={() => void act(async () => {
                        if (c.notice) unwrap(await window.notices?.openSource(c.notice))
                        if (c.mailId) onMail(unwrap(await window.mail?.message({id: c.mailId, markRead: false})))
                    })}>{i.citations.length > 1 ? c.label + '原文' : '查看原文'}</button> : null)}
                    {i.todo?.elearning && <button onClick={() => void act(async () => {
                        unwrap(await window.todos?.openElearning(i.todo!.id))
                    })}>查看作业</button>}
                    {!history && (pending || i.todo || i.event) && <button
                        onClick={() => edit(i)}>{pending ? (i.kind === 'event' ? '加入日历' : '加入待办') : '编辑'}</button>}
                    {!history && pending && <button onClick={() => void decide(i, 'ignored')}>忽略</button>}</div>
            </div>
        </article>
    }

    return <section className="daily-page" aria-label="日报">
        <header>
            <div><h1>{history ? '历史日报' : '日报'}</h1>
                <time>{new Date(today + 'T12:00:00').toLocaleDateString('zh-CN', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                    weekday: 'long'
                })}</time>
            </div>
            <div className="daily-actions"><label>历史日报 <select value={history} onChange={e => {
                setHistory(e.target.value);
                setView(null);
                setIgnored(false);
                setFilter('全部');
                setError('')
            }}>
                <option value="">当前日报</option>
                {view?.dates.map(d => <option key={d}>{d}</option>)}</select></label>
                <button onClick={onSettings}>日报设置</button>
                {!history && <button className="primary-button" disabled={busy || !view}
                                     onClick={() => void generate()}>{report ? '重新生成' : '生成日报'}</button>}</div>
        </header>
        {error && <p className="daily-error" role="alert">{error}</p>}
        {!history && busy && <p role="status">{view?.progress || '正在生成日报'}
            <button onClick={() => void act(async () => {
                unwrap(await api?.cancel())
            })}>取消生成
            </button>
        </p>}
        {view && !report && !busy && <h2>今日尚未生成日报</h2>}
        {report && <>
            <section><h2>今日概览</h2>
                <p>{todayItems.filter(i => i.kind === 'event').length} 项日程 {todayItems.filter(i => i.kind === 'todo' && !i.todo?.completed).length} 项待办
                    {todayItems.filter(i => i.candidateIds.length).length} 项待确认</p>
                {report.overview && <p>{report.overview}</p>}{report.aiError && <p>基础日报 {report.aiError}</p>}
                <details>
                    <summary>来源同步状态 {new Date(report.generated).toLocaleTimeString('zh-CN')} 生成</summary>
                    {report.statuses.map((s, n) => <div key={n}>{s}</div>)}</details>
            </section>
            <section><h2>今日事项</h2>
                <div className="daily-actions">{filters.map(f => <button key={f} aria-pressed={filter === f}
                                                                         onClick={() => setFilter(f)}>{f} {todayItems.filter(i => matches(i, f)).length}</button>)}</div>
                {todayItems.filter(i => matches(i, filter)).map(row)}
                {!todayItems.some(i => matches(i, filter)) && <p>没有符合条件的事项</p>}</section>
            <section><h2>未来七天</h2>{[...new Set(future.map(i => i.date))].map(d => <div key={d}><h3>{d}</h3>
                {future.filter(i => i.date === d && (!i.course || i.conflict)).map(row)}
                {future.some(i => i.date === d && i.course && !i.conflict) && <details>
                    <summary>查看普通课程</summary>
                    {future.filter(i => i.date === d && i.course && !i.conflict).map(row)}</details>}</div>)}
                {!future.length && <p>暂无近期事项</p>}</section>
            {!!news.length && <section><h2>重要动态</h2>{news.map(row)}</section>}
            {!!report.advice.length &&
                <section><h2>AI 处理建议</h2>{report.advice.map((a, n) => <div key={n}><p>{a.text}</p>
                    <div className="daily-actions">{items.some(i => i.id === a.itemId) && <button onClick={() => {
                        const item = items.find(i => i.id === a.itemId)!
                        setFilter(item.todo?.completed ? '已完成' : '全部')
                        requestAnimationFrame(() => {
                            const el = document.getElementById('daily-' + item.id);
                            el?.closest('details')?.setAttribute('open', '');
                            related(item.id)
                        })
                    }}>查看关联事项</button>}{!history && a.action && <button onClick={() => {
                        select(null);
                        setDialogError('');
                        setDraft({
                            title: a.action, notes: a.text,
                            dueDate: '', dueTime: '', reminderMinutes: -1, completed: false
                        })
                    }}>创建待办</button>}{!history && a.action && <button onClick={() => {
                        select(null);
                        setEvent({
                            title: a.action,
                            notes: a.text,
                            startDate: today,
                            endDate: today,
                            startTime: '',
                            endTime: '',
                            location: '',
                            allDay: false,
                            reminderMinutes: -1
                        })
                    }}>安排日程</button>}</div>
                </div>)}</section>}</>}
        {!history && !!view?.ignored.length && <section>
            <button onClick={() => setIgnored(!showIgnored)}>已忽略事项 {view.ignored.length}</button>
            {showIgnored && view.ignored.map(i => <p key={i.id}>{i.date} {i.title}
                <button onClick={() => void decide(i, 'pending')}>恢复</button>
            </p>)}</section>}
        {draft && <TodoDialog draft={draft} busy={saving} error={dialogError} onChange={setDraft} onClose={close}
                              onSave={async () => {
                                  setSaving(true);
                                  setDialogError('')
                                  try {
                                      const value = {...draft, dueTime: draft.dueDate ? draft.dueTime : '00:00'}
                                      if (selected?.candidateIds.length) unwrap(await api?.confirm({
                                          ids: selected.candidateIds,
                                          kind: 'todo',
                                          draft: value
                                      }))
                                      else unwrap(await window.todos?.save(value))
                                      close()
                                  } catch (e) {
                                      setDialogError(message(e))
                                  } finally {
                                      setSaving(false)
                                  }
                              }}/>}
        {event && <CalendarEventDialog date={event.startDate} item={null} initial={event} create={!event.id}
                                       confirmDraft={selected?.candidateIds.length ? d => api!.confirm({
                                           ids: selected.candidateIds,
                                           kind: 'event',
                                           draft: d
                                       }) : undefined}
                                       onSaved={close} onRemoved={close} onClose={close}/>}
    </section>
}
