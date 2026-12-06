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
import {Icon} from './Icon'
import './styles/daily-report.css'

function unwrap<T>(r: Result<T> | undefined): T {
    if (!r) throw new Error('请在桌面应用中打开日报。')
    if (!r.ok) throw new Error(r.error)
    return r.data
}
const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'
const sourceHints: Record<DailySource, string> = {
    calendar: '课表、日程与考试安排',
    todos: '待办事项与 eLearning 作业',
    notices: '校园通知与部门公告',
    mail: '已授权邮箱中的相关邮件',
    weather: '天气与出行提示',
    card: '校园卡余额',
    library: '图书馆拥挤度',
    plugins: '插件在日报存储中提供的内容'
}

export function DailySettingsPanel() {
    const [value, set] = useState<DailySettings | null>(null), [status, feedback] = useState('')
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        let active = true
        void (async () => {
            try {
                const result = unwrap(await window.dailyReport?.settings())
                if (active) set(result)
            } catch (e) {
                if (active) feedback(message(e))
            }
        })()
        return () => {
            active = false
        }
    }, [])
    if (!value) return <div className="general-panel daily-settings">
        <p className="daily-settings-help" role="status">{status || '正在读取日报设置…'}</p>
    </div>
    return <div className="general-panel daily-settings">
        <form onSubmit={async event => {
            event.preventDefault()
            setSaving(true)
            feedback('')
            try {
                unwrap(await window.dailyReport?.configure(value))
                feedback('日报设置已保存')
            } catch (e) {
                feedback(message(e))
            } finally {
                setSaving(false)
            }
        }}>
            <fieldset className="general-setting-group">
                <legend>分析来源</legend>
                <p className="daily-settings-help">选择参与日报生成的数据来源，未选择的内容不会进入分析。</p>
                <div className="daily-source-grid">
                    {(Object.keys(dailySources) as DailySource[]).map(key =>
                        <label key={key}
                               className={`daily-source-option ${value.sources.includes(key) ? 'is-selected' : ''}`}>
                            <input type="checkbox" checked={value.sources.includes(key)} onChange={event => {
                                feedback('')
                                set({
                                    ...value,
                                    sources: event.target.checked
                                        ? [...value.sources, key]
                                        : value.sources.filter(item => item !== key)
                                })
                            }}/>
                            <span><strong>{dailySources[key]}</strong><small>{sourceHints[key]}</small></span>
                        </label>)}
                </div>
            </fieldset>
            <fieldset className="general-setting-group">
                <legend>生成要求</legend>
                <label className="daily-instructions" htmlFor="daily-instructions">
                    <span>补充说明</span>
                    <textarea id="daily-instructions" rows={5} maxLength={2000} value={value.instructions}
                              placeholder="例如：优先提醒与课程、考试和作业相关的事项。"
                              onChange={event => {
                                  feedback('')
                                  set({...value, instructions: event.target.value})
                              }}/>
                    <small>{value.instructions.length} / 2000</small>
                </label>
            </fieldset>
            <div className="daily-settings-footer">
                <button className="primary-button" disabled={saving}>{saving ? '保存中…' : '保存设置'}</button>
                {status && <p className="daily-settings-status" role="status">{status}</p>}
            </div>
        </form>
    </div>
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

function dayText(date: string) {
    return new Date(date + 'T12:00:00').toLocaleDateString('zh-CN', {month: 'long', day: 'numeric', weekday: 'short'})
}

export function DailyReportPage({onMail}: { onMail: (m: MailItem) => void }) {
    const [history, setHistory] = useState(''), [view, setView] = useState<DailyView | null>(null)
    const [error, setError] = useState(''), [working, setWorking] = useState(false), [filter, setFilter] = useState<Filter>('全部')
    const [showIgnored, setIgnored] = useState(false), [saving, setSaving] = useState(false), [dialogError, setDialogError] = useState('')
    const [draft, setDraft] = useState<TodoInput | null>(null), [event, setEvent] = useState<CalendarEventInput | null>(null)
    const [selected, select] = useState<DailyItem | null>(null)
    const request = useRef(0), api = window.dailyReport
    const reload = useCallback(async () => {
        const seq = ++request.current
        try {
            const next = unwrap(await api?.view(history || undefined))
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
            unsubscribe?.()
            request.current++
            clearInterval(timer)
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
            await fn()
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
        select(i)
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
        setEvent(null)
        setDraft(null)
        select(null)
        void reload()
    }
    const decide = (i: DailyItem, state: 'pending' | 'ignored') => act(async () => {
        unwrap(await api?.decide({ids: i.candidateIds, state}))
    })
    const related = (id: string) => document.getElementById('daily-' + id)?.scrollIntoView({block: 'center'})
    function row(i: DailyItem) {
        const pending = !!i.candidateIds.length
        const overdue = i.kind === 'todo' && !i.todo?.completed && i.date &&
            (i.date < today || (i.date === today && i.time && i.time < (history ? new Date(report!.generated) : new Date()).toTimeString().slice(0, 5)))
        return <article className={`daily-row ${overdue ? 'is-overdue' : ''}`} key={i.id} id={'daily-' + i.id}>
            <div className="daily-time">
                {i.kind !== 'news' && i.date && i.date < today && <span>{dayText(i.date)}</span>}
                <strong>{i.kind === 'news' ? '动态' : timeText(i)}</strong>
            </div>
            <div className="daily-row-main">
                <div className="daily-row-title">
                    {i.todo && <input type="checkbox" checked={i.todo.completed} disabled={!!history}
                                      aria-label={'完成 ' + i.title} onChange={event => {
                        const completed = event.target.checked
                        void act(async () => {
                            unwrap(await window.todos?.save({...i.todo!, completed}))
                        })
                    }}/>}
                    <strong>{i.title}</strong>
                    <span className="daily-badges">
                        {pending && <b className="daily-badge is-pending">待确认</b>}
                        {overdue && <b className="daily-badge is-overdue">逾期</b>}
                        {i.conflict && <b className="daily-badge is-warning">时间冲突</b>}
                        {i.sourceConflict && <b className="daily-badge is-warning">来源时间不同</b>}
                    </span>
                </div>
                <div className="daily-meta">
                    <span>{i.kind === 'event' ? '日程' : i.kind === 'todo' ? '待办' : '动态'}</span>
                    {i.place && <span><Icon name="map-pin"/>{i.place}</span>}
                    <span className="daily-sources">{[...new Set(i.citations.map(c => c.label))].join(' · ')}</span>
                </div>
                {(i.conflict || overdue || i.date === today && i.kind === 'todo') && report?.advice.find(a => a.itemId === i.id)?.text &&
                    <p className="daily-row-advice">{report.advice.find(a => a.itemId === i.id)?.text}</p>}
                {i.citations.some(c => c.evidence) && <details className="daily-evidence">
                    <summary>查看依据</summary>
                    {i.citations.filter(c => c.evidence).map((c, n) => <blockquote key={n}>{c.evidence}</blockquote>)}
                </details>}
                <div className="daily-actions">
                    {i.citations.map((c, n) => c.notice || c.mailId ? <button key={n} className="daily-link-button"
                                                                              onClick={() => void act(async () => {
                                                                                  if (c.notice) unwrap(await window.notices?.openSource(c.notice))
                                                                                  if (c.mailId) onMail(unwrap(await window.mail?.message({
                                                                                      id: c.mailId,
                                                                                      markRead: false
                                                                                  })))
                                                                              })}>{i.citations.length > 1 ? c.label + '原文' : '查看原文'}</button> : null)}
                    {i.todo?.elearning && <button className="daily-link-button"
                                                  onClick={() => void act(async () => {
                                                      unwrap(await window.todos?.openElearning(i.todo!.id))
                                                  })}>查看作业</button>}
                    {!history && (pending || i.todo || i.event) &&
                        <button className="daily-link-button"
                                onClick={() => edit(i)}>{pending ? (i.kind === 'event' ? '加入日历' : '加入待办') : '编辑'}</button>}
                    {!history && pending && <button className="daily-link-button is-muted"
                                                    onClick={() => void decide(i, 'ignored')}>忽略</button>}
                </div>
            </div>
        </article>
    }

    const pendingCount = todayItems.filter(i => i.candidateIds.length).length
    return <section className="daily-page" aria-label="日报">
        <header className="daily-header">
            <div className="daily-heading">
                <span className="daily-heading-icon"><Icon name="book"/></span>
                <div>
                    <div className="daily-title-line"><h1>{history ? '历史日报' : '日报'}</h1>{busy &&
                        <span className="daily-live">生成中</span>}</div>
                    <time>{new Date(today + 'T12:00:00').toLocaleDateString('zh-CN', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        weekday: 'long'
                    })}</time>
                </div>
            </div>
            <div className="daily-toolbar">
                <label className="daily-history-select"><span>历史</span><select value={history} onChange={event => {
                    setHistory(event.target.value)
                    setView(null)
                    setIgnored(false)
                    setFilter('全部')
                    setError('')
                }}>
                    <option value="">当前日报</option>
                    {view?.dates.map(date => <option key={date}>{date}</option>)}
                </select></label>
                {!history &&
                    <button className="primary-button" disabled={busy || !view} onClick={() => void generate()}>
                        <Icon name={report ? 'refresh' : 'sparkles'}/>{report ? '重新生成' : '生成日报'}
                    </button>}
            </div>
        </header>
        {error && <p className="daily-alert is-error" role="alert"><Icon name="info"/>{error}</p>}
        {!history && busy && <div className="daily-progress" role="status">
            <span className="daily-spinner" aria-hidden="true"/>
            <span>{view?.progress || '正在生成日报'}</span>
            <button className="daily-link-button" onClick={() => void act(async () => {
                unwrap(await api?.cancel())
            })}>取消生成
            </button>
        </div>}
        {view && !report && !busy && <div className="daily-empty">
            <span className="daily-empty-icon"><Icon name="book"/></span>
            <h2>今天还没有日报</h2>
            <p>生成后会汇总日程、待办、通知和邮件中的相关事项。</p>
            <button className="primary-button" onClick={() => void generate()}><Icon name="sparkles"/>生成日报</button>
        </div>}
        {report && <>
            <section className="daily-card daily-overview">
                <div className="daily-stat-grid">
                    <div className="daily-stat"><Icon
                        name="calendar"/><strong>{todayItems.filter(i => i.kind === 'event').length}</strong><span>日程</span>
                    </div>
                    <div className="daily-stat"><Icon
                        name="todo"/><strong>{todayItems.filter(i => i.kind === 'todo' && !i.todo?.completed).length}</strong><span>待办</span>
                    </div>
                    <div className="daily-stat"><Icon name="check"/><strong>{pendingCount}</strong><span>待确认</span>
                    </div>
                </div>
                {report.overview && <p className="daily-overview-text">{report.overview}</p>}
                {report.aiError && <p className="daily-alert"><Icon name="info"/>基础日报：{report.aiError}</p>}
                <details className="daily-sync">
                    <summary>来源同步状态<span>{new Date(report.generated).toLocaleTimeString('zh-CN')} 生成</span>
                    </summary>
                    <div>{report.statuses.map((status, index) => <p key={index}>{status}</p>)}</div>
                </details>
            </section>
            <section className="daily-card">
                <div className="daily-card-head">
                    <div><h2>今日事项</h2><p>{pendingCount ? `${pendingCount} 项待确认` : '今天没有待确认事项'}</p>
                    </div>
                    <div className="daily-filters" role="group" aria-label="筛选事项">
                        {filters.map(name => <button key={name}
                                                     className={`daily-filter ${filter === name ? 'is-active' : ''}`}
                                                     aria-pressed={filter === name} onClick={() => setFilter(name)}>
                            {name}<span>{todayItems.filter(i => matches(i, name)).length}</span>
                        </button>)}
                    </div>
                </div>
                <div className="daily-list">
                    {todayItems.filter(i => matches(i, filter)).map(row)}
                    {!todayItems.some(i => matches(i, filter)) &&
                        <p className="daily-empty-line">没有符合条件的事项</p>}
                </div>
            </section>
            <section className="daily-card">
                <div className="daily-card-head">
                    <div><h2>未来七天</h2><p>临近的日程、待办和课程安排</p></div>
                </div>
                <div className="daily-list">
                    {[...new Set(future.map(i => i.date))].map(date => <div className="daily-day-group" key={date}>
                        <div className="daily-day-heading">
                            <strong>{dayText(date)}</strong><span>{future.filter(i => i.date === date).length} 项</span>
                        </div>
                        {future.filter(i => i.date === date && (!i.course || i.conflict)).map(row)}
                        {future.some(i => i.date === date && i.course && !i.conflict) &&
                            <details className="daily-course-details">
                                <summary>查看普通课程</summary>
                                {future.filter(i => i.date === date && i.course && !i.conflict).map(row)}
                            </details>}
                    </div>)}
                    {!future.length && <p className="daily-empty-line">暂无近期事项</p>}
                </div>
            </section>
            {!!news.length && <section className="daily-card">
                <div className="daily-card-head">
                    <div><h2>重要动态</h2><p>近期通知与邮件中的重点变化</p></div>
                </div>
                <div className="daily-list">{news.map(row)}</div>
            </section>}
            {!!report.advice.length && <section className="daily-card">
                <div className="daily-card-head">
                    <div><h2>AI 处理建议</h2><p>结合当前事项生成的行动提示</p></div>
                </div>
                <div className="daily-advice-list">
                    {report.advice.map((advice, index) => <article className="daily-advice-card" key={index}>
                        <p>{advice.text}</p>
                        <div className="daily-actions">
                            {items.some(i => i.id === advice.itemId) &&
                                <button className="daily-link-button" onClick={() => {
                                    const item = items.find(i => i.id === advice.itemId)!
                                    setFilter(item.todo?.completed ? '已完成' : '全部')
                                    requestAnimationFrame(() => {
                                        const element = document.getElementById('daily-' + item.id)
                                        element?.closest('details')?.setAttribute('open', '')
                                        related(item.id)
                                    })
                                }}>查看关联事项</button>}
                            {!history && advice.action && <button className="daily-link-button" onClick={() => {
                                select(null)
                                setDialogError('')
                                setDraft({
                                    title: advice.action, notes: advice.text,
                                    dueDate: '', dueTime: '', reminderMinutes: -1, completed: false
                                })
                            }}>创建待办</button>}
                            {!history && advice.action && <button className="daily-link-button" onClick={() => {
                                select(null)
                                setEvent({
                                    title: advice.action, notes: advice.text,
                                    startDate: today, endDate: today, startTime: '', endTime: '',
                                    location: '', allDay: false, reminderMinutes: -1
                                })
                            }}>安排日程</button>}
                        </div>
                    </article>)}
                </div>
            </section>}
        </>}
        {!history && !!view?.ignored.length && <section className="daily-card daily-ignored">
            <button className="daily-ignored-toggle" onClick={() => setIgnored(!showIgnored)}>
                <Icon name="chevron"/><span>已忽略事项</span><b>{view.ignored.length}</b>
            </button>
            {showIgnored && <div className="daily-ignored-list">
                {view.ignored.map(i => <p key={i.id}><span>{i.date} {i.title}</span>
                    <button className="daily-link-button" onClick={() => void decide(i, 'pending')}>恢复</button>
                </p>)}
            </div>}
        </section>}
        {draft && <TodoDialog draft={draft} busy={saving} error={dialogError} onChange={setDraft} onClose={close}
                              onSave={async () => {
                                  setSaving(true)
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
