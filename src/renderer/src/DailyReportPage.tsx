import {DailyHistory} from './DailyHistory'
import {CampusEmpty} from './CampusIcon'
import {type ComponentProps, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {
    dailyEndDate,
    type DailyItem,
    type DailySettings,
    type DailySource,
    dailySources,
    type DailyView,
    defaultDailySettings,
    mergeDailySources
} from '../../shared/daily-report'
import {type CalendarEventInput, localToday} from '../../shared/calendar'
import type {MailItem} from '../../shared/mail'
import {defaultTodoDueTime, type TodoInput} from '../../shared/todos'
import type {Result} from '../../shared/accounts'
import {TodoDialog} from './TodoDialog'
import {CalendarEventDialog} from './CalendarEventDialog'
import {Icon} from './Icon'
import './styles/daily-report.css'

type IconName = ComponentProps<typeof Icon>['name']

const sourceKeys = Object.keys(dailySources) as DailySource[]

const sourceIcons: Record<DailySource, IconName> = {
    calendar: 'calendar',
    todos: 'todo',
    notices: 'notices',
    mail: 'mail',
    weather: 'sun',
    card: 'card',
    library: 'book',
    plugins: 'puzzle',
}

function unwrap<T>(r: Result<T> | undefined): T {
    if (!r) throw new Error('请在桌面应用中打开日报。')
    if (!r.ok) throw new Error(r.error)
    return r.data
}

const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请重试。'

const syncSucceeded = (status: string) => status.endsWith('  已同步') || status.endsWith('  来源列表已同步')

function scrollToDaily(element: HTMLElement | null, block: ScrollLogicalPosition) {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    element?.scrollIntoView({behavior, block})
}

function sameSources(a: readonly DailySource[], b: readonly DailySource[]) {
    return a.length === b.length && a.every(item => b.includes(item))
}

export function DailySettingsPanel() {
    const [value, set] = useState<DailySettings | null>(null)
    const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
    const [saving, setSaving] = useState(false)
    const saved = useRef<DailySettings | null>(null), request = useRef(0), submitting = useRef(false)
    const mounted = useRef(false), api = window.fdunav?.host.dailyReport
    const refresh = useCallback(async () => {
        const seq = ++request.current
        try {
            const latest = unwrap(await api?.settings())
            if (!mounted.current || request.current !== seq) return
            const previous = saved.current
            if (previous && sameSources(previous.sources, latest.sources)) return
            saved.current = latest
            set(draft => previous && draft ? {sources: mergeDailySources(previous.sources, draft.sources, latest.sources)} : latest)
            setStatus(null)
        } catch (e) {
            if (mounted.current && request.current === seq && !saved.current) setStatus({
                kind: 'error',
                text: message(e)
            })
        }
    }, [api])

    useEffect(() => {
        mounted.current = true
        const unsubscribe = api?.onChanged(() => void refresh())
        void refresh()
        return () => {
            mounted.current = false
            request.current++
            unsubscribe?.()
        }
    }, [api, refresh])

    if (!value) {
        return <div className="general-panel daily-settings">
            {status?.kind === 'error'
                ? <p className="account-error" role="alert">{status.text}</p>
                : <p className="daily-settings-loading" role="status">正在读取日报设置…</p>}
        </div>
    }

    const selectedCount = value.sources.length
    const allSelected = selectedCount === sourceKeys.length
    const isDefault = sameSources(value.sources, defaultDailySettings.sources)

    const saveSettings = async () => {
        const previous = saved.current
        if (!previous || submitting.current) return
        submitting.current = true
        setSaving(true)
        setStatus(null)
        try {
            unwrap(await api?.configure({...value, previousSources: previous.sources}))
            if (!mounted.current) return
            request.current++
            const latest = saved.current ?? previous
            const next = {sources: mergeDailySources(previous.sources, value.sources, latest.sources)}
            saved.current = next
            set(next)
            setStatus({kind: 'ok', text: '日报设置已保存'})
            void refresh()
        } catch (e) {
            if (mounted.current) setStatus({kind: 'error', text: message(e)})
        } finally {
            submitting.current = false
            if (mounted.current) setSaving(false)
        }
    }

    return <div className="general-panel daily-settings">
        <form className="daily-settings-form" onSubmit={event => {
            event.preventDefault()
            void saveSettings()
        }}>
            <fieldset className="general-setting-group daily-sources-group" disabled={saving}>
                <legend className="sr-only">来源</legend>
                <div className="daily-settings-head">
                    <h2>来源</h2>
                    <div className="daily-settings-tools">
                        <span className="daily-count-pill">已选 {selectedCount} / {sourceKeys.length}</span>
                        {!allSelected && <button type="button" className="daily-subtle-action" onClick={() => {
                            setStatus(null)
                            set({...value, sources: [...sourceKeys]})
                        }}>全选</button>}
                        {!isDefault && <button type="button" className="daily-subtle-action" onClick={() => {
                            setStatus(null)
                            set({...value, sources: [...defaultDailySettings.sources]})
                        }}>恢复默认</button>}
                    </div>
                </div>
                <div className="daily-source-grid">
                    {sourceKeys.map(key => {
                        const checked = value.sources.includes(key)
                        return <label key={key} className={`daily-source-card ${checked ? 'is-selected' : ''}`}>
                            <input type="checkbox" className="sr-only" checked={checked} onChange={event => {
                                setStatus(null)
                                set({
                                    ...value,
                                    sources: event.target.checked
                                        ? [...value.sources, key]
                                        : value.sources.filter(item => item !== key)
                                })
                            }}/>
                            <Icon name={sourceIcons[key]} className="daily-source-icon"/>
                            <span className="daily-source-name">{dailySources[key]}</span>
                            <span className="daily-switch-track" aria-hidden="true"><span/></span>
                        </label>
                    })}
                </div>
            </fieldset>
            <div className="daily-settings-footer">
                <button type="submit" className="primary-button" disabled={saving}>
                    {saving ? '保存中…' : '保存设置'}
                </button>
                {status && <p className={`daily-settings-feedback is-${status.kind}`}
                              role={status.kind === 'error' ? 'alert' : 'status'}>
                    <Icon name={status.kind === 'ok' ? 'check' : 'info'}/>
                    <span>{status.text}</span>
                </p>}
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

function shortDateText(date: string) {
    return new Date(date + 'T12:00:00').toLocaleDateString('zh-CN', {month: 'numeric', day: 'numeric'})
}

function kindMeta(kind: DailyItem['kind']): { label: string; icon: IconName } {
    if (kind === 'event') return {label: '日程', icon: 'calendar'}
    if (kind === 'todo') return {label: '待办', icon: 'todo'}
    return {label: '动态', icon: 'notices'}
}

function TodayList({filter, children}: {filter: Filter; children: ReactNode}) {
    const panel = useRef<HTMLDivElement>(null)
    const previous = useRef<{filter: Filter; height: number} | null>(null)
    useLayoutEffect(() => {
        const node = panel.current
        const list = node?.firstElementChild
        if (!node || !list || !node.animate) return
        const before = previous.current
        const height = list.getBoundingClientRect().height
        previous.current = {filter, height}
        if (!before || filter === before.filter && height === before.height) return
        const running = node.getAnimations().find(animation => animation.id === 'today-resize')
        const start = running ? node.getBoundingClientRect().height : before.height
        running?.cancel()
        if (start === height || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
        node.animate([{height: start + 'px'}, {height: height + 'px'}], {
            id: 'today-resize', duration: 220, easing: 'cubic-bezier(.22,.75,.25,1)'
        })
    })
    return <div className="daily-results" ref={panel} data-local-motion="">
        <div className="daily-list" key={filter}>{children}</div>
    </div>
}

export function DailyReportPage({onMail}: { onMail: (m: MailItem) => void }) {
    const [history, setHistory] = useState(''), [view, setView] = useState<DailyView | null>(null)
    const [error, setError] = useState(''), [working, setWorking] = useState(false), [filter, setFilter] = useState<Filter>('全部')
    const [showIgnored, setIgnored] = useState(false), [saving, setSaving] = useState(false), [dialogError, setDialogError] = useState('')
    const [draft, setDraft] = useState<TodoInput | null>(null), [event, setEvent] = useState<CalendarEventInput | null>(null)
    const [selected, select] = useState<DailyItem | null>(null)
    const [highlightedId, setHighlightedId] = useState('')
    const [dates, setDates] = useState<string[]>([])
    const request = useRef(0), selectedDate = useRef(''), mounted = useRef(false), api = window.fdunav?.host.dailyReport
    const highlightTimer = useRef<number | undefined>(undefined)
    const [loadError, setLoadError] = useState('')

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
            window.clearTimeout(highlightTimer.current)
        }
    }, [])

    const reload = useCallback(async () => {
        if (!mounted.current) return
        const seq = ++request.current
        try {
            const next = unwrap(await api?.view(selectedDate.current || undefined))
            if (seq === request.current) {
                setView(next)
                setDates(next.dates)
                setLoadError('')
            }
        } catch (e) {
            if (seq === request.current) setLoadError(message(e))
        }
    }, [api])

    useEffect(() => {
        void reload()
        const timer = window.setInterval(() => {
            if (!document.hidden && !history) void reload()
        }, working || view?.progress ? 800 : 60000)
        const onReload = () => void reload()
        const unsubscribe = !history ? api?.onChanged(onReload) : undefined
        window.addEventListener('focus', onReload)
        return () => {
            unsubscribe?.()
            request.current++
            clearInterval(timer)
            window.removeEventListener('focus', onReload)
        }
    }, [api, reload, history, working, !!view?.progress])

    const report = view?.report, today = report?.date ?? (history || localToday()), items = report?.items ?? [],
        busy = !history && (working || !!view?.progress)
    const todayItems = items.filter(i => i.kind !== 'news' && (!i.date || i.date <= today))
    const future = items.filter(i => i.kind !== 'news' && i.date > today)
    const futureByDate = new Map<string, DailyItem[]>()
    for (const item of future) {
        const group = futureByDate.get(item.date)
        if (group) group.push(item)
        else futureByDate.set(item.date, [item])
    }
    const news = items.filter(i => i.kind === 'news')

    const referenceTime = (history && report ? new Date(report.generated) : new Date()).toTimeString().slice(0, 5)
    const isOverdue = (i: DailyItem) =>
        i.kind === 'todo' && !i.todo?.completed && !!i.date &&
        (i.date < today || (i.date === today && !!i.time && i.time < referenceTime))

    const eventCount = todayItems.filter(i => i.kind === 'event').length
    const todoCount = todayItems.filter(i => i.kind === 'todo' && !i.todo?.completed).length
    const pendingCount = todayItems.filter(i => i.candidateIds.length).length

    const okStatuses = report?.statuses.filter(syncSucceeded).length ?? 0
    const attentionStatuses = (report?.statuses.length ?? 0) - okStatuses
    const hasSideColumn = !!report && (report.advice.length > 0 || news.length > 0)

    async function act(fn: () => Promise<void>) {
        const date = selectedDate.current
        setError('')
        try {
            await fn()
            await reload()
        } catch (e) {
            if (mounted.current && date === selectedDate.current) setError(message(e))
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
            dueDate: i.date, dueTime: i.time || defaultTodoDueTime, completed: false, reminderMinutes: -1
        })
        else setEvent(i.event ?? {
            title: i.title,
            startDate: i.date,
            endDate: dailyEndDate(i),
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
    const related = (id: string) => {
        const target = document.getElementById('daily-' + id)
        if (!target) return
        scrollToDaily(target, 'center')
        setHighlightedId(id)
        window.clearTimeout(highlightTimer.current)
        highlightTimer.current = window.setTimeout(() => {
            if (mounted.current) setHighlightedId('')
        }, 1800)
    }

    const jumpToFilter = (next: Filter) => {
        setFilter(next)
        scrollToDaily(document.getElementById('daily-today-card'), 'nearest')
    }

    function row(i: DailyItem) {
        const pending = !!i.candidateIds.length
        const overdue = isOverdue(i)
        const {todo} = i
        const completed = !!todo?.completed
        const kind = kindMeta(i.kind)
        const sources = [...new Set(i.citations.map(c => c.label))].filter(label =>
            label !== kind.label && !(i.kind === 'event' && label === '日历'))
        const inlineAdvice = (i.conflict || overdue || (i.date === today && i.kind === 'todo'))
            ? report?.advice.find(a => a.itemId === i.id)?.text
            : undefined
        const rowClass = [
            'daily-row',
            overdue && 'is-overdue',
            pending && 'is-pending',
            completed && 'is-completed',
            i.kind === 'news' && 'is-news',
            i.kind === 'event' && 'is-event',
            highlightedId === i.id && 'is-highlighted'
        ].filter(Boolean).join(' ')

        return <article className={rowClass} key={i.id} id={'daily-' + i.id}>
            <div className="daily-time">
                {i.kind === 'news'
                    ? <strong>{i.date ? shortDateText(i.date) : '动态'}</strong>
                    : <>
                        {i.date && i.date < today && <span className="daily-time-date">{dayText(i.date)}</span>}
                        {i.kind === 'event' && !i.allDay && i.time && i.end
                            ? <><strong>{i.time}</strong><span className="daily-time-end">{i.end}</span></>
                            : <strong>{timeText(i)}</strong>}
                    </>}
            </div>
            <div className="daily-row-main">
                <div className="daily-row-title">
                    {todo && <button type="button" className="daily-todo-check"
                                     aria-pressed={completed}
                                     disabled={!!history}
                                     aria-label={`${completed ? '标记为待完成' : '标记为已完成'}：${i.title}`}
                                     title={completed ? '标记为待完成' : '标记为已完成'}
                                     onClick={() => void act(async () => {
                                         unwrap(await window.fdunav?.host.todos?.save({...todo, completed: !completed}))
                                     })}>
                        <Icon name="check"/>
                    </button>}
                    <strong className="daily-item-title">{i.title}</strong>
                    <span className="daily-badges">
                        {pending && <b className="daily-badge is-pending">待确认</b>}
                        {overdue && <span className="sr-only">已逾期</span>}
                        {i.conflict && <b className="daily-badge is-warning">时间冲突</b>}
                        {i.sourceConflict && <b className="daily-badge is-warning">来源时间不同</b>}
                    </span>
                </div>
                <div className="daily-meta">
                    {i.kind !== 'event' && <span className="daily-kind-label"><Icon name={kind.icon}/>{kind.label}</span>}
                    {i.place && <span className="daily-place"><Icon name="map-pin"/>{i.place}</span>}
                    {sources.length > 0 && <span className="daily-sources">
                        {sources.map(label => <span key={label} className="daily-source-tag">{label}</span>)}
                    </span>}
                </div>
                {inlineAdvice &&
                    <p className={`daily-row-advice ${overdue ? 'is-overdue' : i.conflict ? 'is-warning' : ''}`}>
                        <Icon name="sparkles"/>
                        <span>{inlineAdvice}</span>
                    </p>}
                {i.citations.some(c => c.evidence) && <details className="daily-evidence">
                    <summary><Icon name="chevron"/><span>查看依据</span></summary>
                    <div className="daily-evidence-body">
                        {i.citations.filter(c => c.evidence).map((c, n) => <blockquote
                            key={n}>{c.evidence}</blockquote>)}
                    </div>
                </details>}
                <div className="daily-actions">
                    {!history && pending && <button type="button" className="daily-action-btn"
                                                    onClick={() => {
                                                        edit(i);
                                                    }}>
                        <Icon name="plus"/>{i.kind === 'event' ? '加入日历' : '加入待办'}
                    </button>}
                    {i.citations.map((c, n) => c.notice || c.mailId ? <button key={n} type="button"
                                                                              className="daily-action-btn"
                                                                              onClick={() => void act(async () => {
                                                                                  if (c.notice) unwrap(await window.fdunav?.host.notices?.openSource(c.notice))
                                                                                  if (c.mailId) onMail(unwrap(await window.fdunav?.host.mail?.message({
                                                                                      id: c.mailId,
                                                                                      markRead: false
                                                                                  })))
                                                                              })}>
                        <Icon name="external"/>{i.citations.length > 1 ? c.label + '原文' : '查看原文'}
                    </button> : null)}
                    {todo?.elearning && <button type="button" className="daily-action-btn"
                                                onClick={() => void act(async () => {
                                                    unwrap(await window.fdunav?.host.todos?.openElearning(todo.id))
                                                })}>
                        <Icon name="external"/>查看作业
                    </button>}
                    {!history && !pending && i.todo && <button type="button" className="daily-action-btn"
                                                                            onClick={() => {
                                                                                edit(i);
                                                                            }}>
                        <Icon name="pencil"/>编辑
                    </button>}
                    {!history && pending && <button type="button" className="daily-action-btn is-ghost"
                                                    onClick={() => void decide(i, 'ignored')}>
                        忽略
                    </button>}
                </div>
            </div>
            {!history && !pending && i.event && <button type="button" className="daily-edit-event"
                    aria-label={'编辑日程：' + i.title} onClick={() => edit(i)}>
                <Icon name="pencil"/>
            </button>}
        </article>
    }

    const filteredToday = todayItems.filter(i => matches(i, filter))

    const saveTodo = async () => {
        if (!draft) return false
        setSaving(true)
        setDialogError('')
        try {
            const value = {...draft, dueTime: draft.dueDate ? draft.dueTime : '00:00'}
            if (selected?.candidateIds.length) unwrap(await api?.confirm({
                ids: selected.candidateIds,
                kind: 'todo',
                draft: value
            }))
            else unwrap(await window.fdunav?.host.todos?.save(value))
            return true
        } catch (e) {
            setDialogError(message(e))
            return false
        } finally {
            setSaving(false)
        }
    }

    return <section className="daily-page" aria-label="日报">
        <header className="daily-header">
            <div className="daily-heading">
                <Icon name="news" className="daily-heading-icon"/>
                <div className="daily-heading-text">
                    <div className="daily-title-line">
                        <h1>{history ? '历史日报' : '日报'}</h1>
                        {busy &&
                            <span className="daily-live"><Icon name="refresh" className="is-spinning"/>生成中</span>}
                    </div>
                    <time dateTime={today}>{new Date(today + 'T12:00:00').toLocaleDateString('zh-CN', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        weekday: 'long'
                    })}</time>
                </div>
            </div>
            <div className="daily-toolbar">
                <DailyHistory value={history} dates={dates} onChange={date => {
                    selectedDate.current = date
                    request.current++
                    setHistory(date)
                    setLoadError('')
                    setView(null)
                    setIgnored(false)
                    setFilter('全部')
                    setError('')
                }}/>
                {!history && (report || busy) &&
                    <button type="button" className="primary-button daily-generate-btn" disabled={busy || !view}
                            onClick={() => void generate()}>
                        <Icon name={report ? 'refresh' : 'sparkles'} className={busy ? 'is-spinning' : ''}/>
                        {report ? '重新生成' : '生成日报'}
                    </button>}
            </div>
        </header>

        {(error || loadError) && <div className="daily-banner is-error" role="alert">
            <Icon name="info"/>
            <span>{error || loadError}</span>
        </div>}

        {!history && busy && <div className="daily-progress" role="status">
            <Icon name="refresh" className="is-spinning"/>
            <span className="daily-progress-text">{view?.progress || '正在生成日报'}</span>
            <button type="button" className="secondary-button daily-cancel-btn" onClick={() => void act(async () => {
                unwrap(await api?.cancel())
            })}>取消生成
            </button>
        </div>}

        {view && !report && !busy && <div className="daily-empty">
            <CampusEmpty/>
            <h2>暂无日报</h2>
            {!history && <button type="button" className="primary-button" onClick={() => void generate()}>
                <Icon name="sparkles"/>生成日报
            </button>}
        </div>}

        {report && <>
            <section className="daily-card daily-overview" aria-label="今日概览">
                <div className="daily-card-head">
                    <h2><Icon name="dashboard"/>今日概览</h2>
                    <time className="daily-generated-time" dateTime={report.generated}>
                        {new Date(report.generated).toLocaleTimeString('zh-CN', {
                            hour: '2-digit',
                            minute: '2-digit'
                        })} 生成
                    </time>
                </div>

                <div className="daily-stat-grid">
                    <button type="button" className={`daily-stat-card ${filter === '日程' ? 'is-active' : ''}`}
                            onClick={() => {
                                jumpToFilter('日程');
                            }}>
                        <span className="daily-stat-head">
                            <Icon name="calendar"/>
                            <span>今日日程</span>
                        </span>
                        <div className="daily-stat-value">
                            <strong>{eventCount}</strong>
                            <span>项</span>
                        </div>
                    </button>
                    <button type="button" className={`daily-stat-card ${filter === '待办' ? 'is-active' : ''}`}
                            onClick={() => {
                                jumpToFilter('待办');
                            }}>
                        <span className="daily-stat-head">
                            <Icon name="todo"/>
                            <span>待办事项</span>
                        </span>
                        <div className="daily-stat-value">
                            <strong>{todoCount}</strong>
                            <span>项</span>
                        </div>
                    </button>
                    <button type="button"
                            className={`daily-stat-card ${pendingCount > 0 ? 'has-pending' : ''} ${filter === '待确认' ? 'is-active' : ''}`}
                            onClick={() => {
                                jumpToFilter('待确认');
                            }}>
                        <span className="daily-stat-head">
                            <Icon name="check"/>
                            <span>待确认</span>
                        </span>
                        <div className="daily-stat-value">
                            <strong>{pendingCount}</strong>
                            <span>项</span>
                        </div>
                    </button>
                </div>

                {report.overview && <div className="daily-overview-body">
                    <p className="daily-overview-text">{report.overview}</p>
                </div>}

                {report.aiError && <div className="daily-banner is-warning">
                    <Icon name="info"/>
                    <span>基础日报：{report.aiError}</span>
                </div>}

                {report.statuses.length > 0 && <details className="daily-sync">
                    <summary className="daily-sync-summary">
                        <Icon name="chevron" className="daily-sync-chevron"/>
                        <span>来源同步状态</span>
                        <span className="daily-sync-pills">
                            {okStatuses > 0 && <span className="daily-sync-pill is-ok">{okStatuses} 已同步</span>}
                            {attentionStatuses > 0 &&
                                <span className="daily-sync-pill is-attention">{attentionStatuses} 需注意</span>}
                        </span>
                    </summary>
                    <div className="daily-sync-list">
                        {report.statuses.map((item, index) => <p key={index}
                                                                 className={syncSucceeded(item) ? 'is-ok' : 'is-attention'}>
                            <span>{item}</span>
                        </p>)}
                    </div>
                </details>}
            </section>

            <div className={`daily-body ${hasSideColumn ? 'has-side' : ''}`}>
                <div className="daily-main-column">
                    <section className="daily-card" id="daily-today-card" aria-label="今日事项">
                        <div className="daily-card-head daily-today-head">
                            <h2><Icon name="calendar"/>今日事项</h2>
                            <div className="daily-filters" role="group" aria-label="筛选事项">
                                {filters.map(name => {
                                    const count = todayItems.filter(i => matches(i, name)).length
                                    return <button key={name} type="button"
                                                   className={`daily-filter ${filter === name ? 'is-active' : ''}`}
                                                   aria-pressed={filter === name}
                                                   onClick={() => {
                                                       setFilter(name);
                                                   }}>
                                        <span>{name}</span>
                                        <span className="daily-filter-count">{count}</span>
                                    </button>
                                })}
                            </div>
                        </div>
                        <TodayList filter={filter}>
                            {filteredToday.map(row)}
                            {!filteredToday.length && <p className="daily-empty-line">没有符合条件的事项</p>}
                        </TodayList>
                    </section>

                    <section className="daily-card" aria-label="未来七天">
                        <div className="daily-card-head">
                            <h2><Icon name="compass"/>未来七天</h2>
                            {future.length > 0 && <span className="daily-count-pill">{future.length} 项</span>}
                        </div>
                        <div className="daily-list">
                            {[...futureByDate].map(([date, entries]) =>
                                <section className="daily-day-group" key={date}>
                                    <header className="daily-day-heading">
                                        <h3>
                                            <time dateTime={date}>{dayText(date)}</time>
                                        </h3>
                                        <span className="daily-count-pill">{entries.length} 项</span>
                                    </header>
                                    <div className="daily-day-rows">
                                        {entries.map(row)}
                                    </div>
                                </section>)}
                            {!future.length && <p className="daily-empty-line">暂无近期事项</p>}
                        </div>
                    </section>
                </div>

                {hasSideColumn && <div className="daily-side-column">
                    {!!report.advice.length && <section className="daily-card" aria-label="AI 处理建议">
                        <div className="daily-card-head">
                            <h2><Icon name="sparkles"/>AI 处理建议</h2>
                            <span className="daily-count-pill">{report.advice.length} 条</span>
                        </div>
                        <div className="daily-advice-list">
                            {report.advice.map((advice, index) => <article className="daily-advice-card" key={index}>
                                <p>{advice.text}</p>
                                <div className="daily-actions">
                                    {items.some(i => i.id === advice.itemId) &&
                                        <button type="button" className="daily-action-btn" onClick={() => {
                                            const item = items.find(i => i.id === advice.itemId)
                                            if (!item) return
                                            setFilter(item.todo?.completed ? '已完成' : '全部')
                                            requestAnimationFrame(() => {
                                                related(item.id);
                                            })
                                        }}>
                                            <Icon name="search"/>查看关联事项
                                        </button>}
                                    {!history && advice.action &&
                                        <button type="button" className="daily-action-btn"
                                                onClick={() => {
                                                    select(null)
                                                    setDialogError('')
                                                    setDraft({
                                                        title: advice.action, notes: advice.text,
                                                        dueDate: '', dueTime: '',
                                                        reminderMinutes: -1, completed: false
                                                    })
                                                }}>
                                            <Icon name="todo"/>创建待办
                                        </button>}
                                    {!history && advice.action &&
                                        <button type="button" className="daily-action-btn"
                                                onClick={() => {
                                                    select(null)
                                                    setEvent({
                                                        title: advice.action, notes: advice.text,
                                                        startDate: today, endDate: today,
                                                        startTime: '', endTime: '',
                                                        location: '', allDay: false,
                                                        reminderMinutes: -1
                                                    })
                                                }}>
                                            <Icon name="calendar"/>安排日程
                                        </button>}
                                </div>
                            </article>)}
                        </div>
                    </section>}

                    {!!news.length && <section className="daily-card" aria-label="重要动态">
                        <div className="daily-card-head">
                            <h2><Icon name="notices"/>重要动态</h2>
                            <span className="daily-count-pill">{news.length} 条</span>
                        </div>
                        <div className="daily-list">{news.map(row)}</div>
                    </section>}
                </div>}
            </div>
        </>}

        {!history && !!view?.ignored.length && <section className="daily-card daily-ignored" aria-label="已忽略事项">
            <button type="button" className="daily-ignored-toggle" aria-expanded={showIgnored}
                    onClick={() => {
                        setIgnored(!showIgnored);
                    }}>
                <Icon name="chevron" className="daily-ignored-chevron"/>
                <Icon name="eye-off"/>
                <span>已忽略事项</span>
                <span className="daily-count-pill">{view.ignored.length}</span>
            </button>
            {showIgnored && <div className="daily-ignored-list">
                {view.ignored.map(i => <div className="daily-ignored-row" key={i.id}>
                    <div className="daily-ignored-info">
                        {i.date && <time dateTime={i.date}>{i.date}</time>}
                        <span>{i.title}</span>
                    </div>
                    <button type="button" className="daily-action-btn" onClick={() => void decide(i, 'pending')}>
                        <Icon name="reset"/>恢复
                    </button>
                </div>)}
            </div>}
        </section>}

        {draft && <TodoDialog draft={draft} busy={saving} error={dialogError} onChange={setDraft} onClose={close}
                              onSave={saveTodo}/>}
        {event && <CalendarEventDialog date={event.startDate} item={null} initial={event} create={!event.id}
                                       confirmDraft={selected?.candidateIds.length && api ? d => api.confirm({
                                           ids: selected.candidateIds,
                                           kind: 'event',
                                           draft: d
                                       }) : undefined}
                                       onClose={close}/>}
    </section>
}
