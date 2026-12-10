import {type CSSProperties, type DragEvent, type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {
    calendarDate, type CalendarEvent, type CalendarEventInput, calendarOccurrences, calendarWeekdays,
    localToday, lunarDate, monthDates, shiftCalendarDate, timeLabel
} from '../../../src/shared/calendar'
import {defaultDesktopCalendarAppearance, type DesktopCalendarAppearance, type DesktopCalendarSnapshot, type DesktopCalendarAPI} from './types'
import type {Result} from '../../../src/shared/accounts'
import type {Todo, TodoInput} from '../../../src/shared/todos'
import {calendarReminderOptions, type CalendarReminderMinutes} from '../../../src/shared/calendar-reminders'
import {Icon} from '../../../src/renderer/src/Icon'
import {TodoDialog} from '../../../src/renderer/src/TodoDialog'
import {applyTheme} from '../../../src/renderer/src/theme'
import './desktop-calendar.css'

const todoMime = 'application/x-fdunav-todo'
const appearanceColors = [
    {name: '雾白', color: '#f8faff'},
    {name: '墨灰', color: '#1c1f27'},
    {name: '暖米', color: '#eadcc8'},
    {name: '雾蓝', color: '#bdd5ee'},
    {name: '浅绿', color: '#c7e5d6'},
    {name: '淡紫', color: '#d8cdea'}
]

function appearanceStyle(appearance: DesktopCalendarAppearance): CSSProperties {
    const color = appearance.backgroundColor
    let colorScheme: 'light' | 'dark' | undefined
    if (color) {
        const [r, g, b] = [1, 3, 5].map(index => {
            const value = parseInt(color.slice(index, index + 2), 16) / 255
            return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
        })
        colorScheme = .2126 * r + .7152 * g + .0722 * b > .179 ? 'light' : 'dark'
    }
    return {
        '--desktop-opacity': `${appearance.opacity}%`,
        '--desktop-layer-opacity': `${Math.min(100, appearance.opacity / .85)}%`,
        ...(color ? {'--desktop-base': color, colorScheme} : {})
    } as CSSProperties
}

function Modal({title, children, busy, onClose}: {title: string; children: ReactNode; busy: boolean; onClose: () => void}) {
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        dialog.current?.showModal()
    }, [])
    return <dialog className="calendar-dialog desktop-calendar-dialog" ref={dialog} aria-label={title}
                   onCancel={event => {event.preventDefault(); if (!busy) onClose()}}>
        <div className="calendar-dialog-header">
            <strong>{title}</strong>
            <button type="button" className="icon-button" disabled={busy} aria-label="关闭" onClick={onClose}>
                <Icon name="close"/>
            </button>
        </div>
        {children}
    </dialog>
}

function EventFields({draft, change, disabled, compact = false}: {
    draft: CalendarEventInput; change: (draft: CalendarEventInput) => void; disabled: boolean; compact?: boolean
}) {
    return <>
        <label>名称<input value={draft.title} required maxLength={200} disabled={disabled}
                          onChange={event => change({...draft, title: event.target.value})}/></label>
        <label className="desktop-calendar-check"><input type="checkbox" checked={draft.allDay} disabled={disabled}
            onChange={event => change({...draft, allDay: event.target.checked,
                ...(event.target.checked ? {} : {startTime: '09:00', endTime: '10:00'})})}/>全天</label>
        <div className="calendar-form-row">
            <label>开始日期<input type="date" value={draft.startDate} min="1900-01-01" max="2100-12-31" required disabled={disabled}
                onChange={event => change({...draft, startDate: event.target.value,
                    endDate: event.target.value > draft.endDate ? event.target.value : draft.endDate})}/></label>
            {!draft.allDay && <label>开始时间<input type="time" required value={draft.startTime} disabled={disabled}
                onChange={event => change({...draft, startTime: event.target.value})}/></label>}
        </div>
        <div className="calendar-form-row">
            <label>结束日期<input type="date" value={draft.endDate} min={draft.startDate} max="2100-12-31" required disabled={disabled}
                onChange={event => change({...draft, endDate: event.target.value})}/></label>
            {!draft.allDay && <label>结束时间<input type="time" required value={draft.endTime} disabled={disabled}
                onChange={event => change({...draft, endTime: event.target.value})}/></label>}
        </div>
        {!compact && <label>提醒时间<select value={draft.reminderMinutes} disabled={disabled}
            onChange={event => change({...draft, reminderMinutes: Number(event.target.value) as CalendarReminderMinutes})}>
            {calendarReminderOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>}
        <label>地点<input value={draft.location} maxLength={500} disabled={disabled}
            onChange={event => change({...draft, location: event.target.value})}/></label>
        <label>备注<textarea rows={compact ? 2 : 3} maxLength={5000} value={draft.notes} disabled={disabled}
            onChange={event => change({...draft, notes: event.target.value})}/></label>
    </>
}

export function DesktopCalendar({api}: {api: DesktopCalendarAPI}) {
    const [snapshot, setSnapshot] = useState<DesktopCalendarSnapshot | null>(null)
    const [today, setToday] = useState(localToday)
    const [date, setDate] = useState(localToday)
    const [selectedDate, setSelectedDate] = useState(localToday)
    const [quickTitle, setQuickTitle] = useState('')
    const [completedVisible, setCompletedVisible] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [todoDraft, setTodoDraft] = useState<TodoInput | null>(null)
    const [eventDraft, setEventDraft] = useState<CalendarEventInput | null>(null)
    const [confirmEventRemove, setConfirmEventRemove] = useState(false)
    const [assistantOpen, setAssistantOpen] = useState(false)
    const [assistantText, setAssistantText] = useState('')
    const [preferredDate, setPreferredDate] = useState(localToday)
    const [drafts, setDrafts] = useState<{event: CalendarEventInput; selected: boolean}[]>([])
    const [dragDate, setDragDate] = useState<string | null>(null)
    const [dragging, setDragging] = useState(false)
    const [assigning, setAssigning] = useState<string | null>(null)
    const [appearanceDraft, setAppearanceDraft] = useState<DesktopCalendarAppearance | null>(null)
    const pending = useRef(false)
    const revision = useRef(0)
    const mounted = useRef(true)
    const accountKey = snapshot?.accountKey
    const locked = snapshot?.settings.locked ?? false
    const canEdit = !!accountKey && !locked && !!snapshot?.settings.visible && !busy
    const appearance = appearanceDraft ?? snapshot?.settings.appearance ?? defaultDesktopCalendarAppearance()

    const refresh = useCallback(async () => {
        const id = ++revision.current
        try {
            const result = await api.snapshot()
            if (id !== revision.current || !mounted.current) return
            if (result.ok) {
                setSnapshot(result.data)
                applyTheme(result.data.theme)
                setToday(localToday())
            } else setError(result.error)
        } catch {
            if (id === revision.current && mounted.current) setError('无法读取桌面日历。')
        }
    }, [api])

    useEffect(() => {
        mounted.current = true
        void refresh()
        const unsubscribe = api.onChanged(() => void refresh())
        const timer = window.setInterval(() => void refresh(), 5000)
        return () => {
            mounted.current = false
            revision.current++
            unsubscribe()
            window.clearInterval(timer)
        }
    }, [api, refresh])

    useEffect(() => {
        setTodoDraft(null)
        setEventDraft(null)
        setAssistantOpen(false)
        setAssistantText('')
        setDrafts([])
        setQuickTitle('')
        setAssigning(null)
        setDragging(false)
        setDragDate(null)
    }, [accountKey, locked])

    useEffect(() => {
        if (locked || !snapshot?.settings.visible) setAppearanceDraft(null)
    }, [locked, snapshot?.settings.visible])

    useEffect(() => setConfirmEventRemove(false), [eventDraft?.id])

    async function run<T>(action: () => Promise<Result<T>>, success?: (value: T) => void) {
        if (pending.current) return
        pending.current = true
        setBusy(true)
        setError('')
        try {
            const result = await action()
            if (!mounted.current) return
            if (result.ok) {
                success?.(result.data)
                await refresh()
            } else setError(result.error)
        } catch (cause) {
            if (mounted.current) setError(cause instanceof Error ? cause.message : '操作失败，请重试。')
        } finally {
            pending.current = false
            if (mounted.current) setBusy(false)
        }
    }

    const dates = useMemo(() => monthDates(date), [date])
    const occurrenceGroups = useMemo(() => {
        const groups = new Map<string, {event: CalendarEvent; time: string}[]>()
        for (const occurrence of calendarOccurrences(null, snapshot?.events ?? [], dates[0], dates.at(-1)!)) {
            if (!occurrence.event) continue
            const items = groups.get(occurrence.date) ?? []
            items.push({event: occurrence.event, time: occurrence.allDay ? '' : timeLabel(occurrence.startMinute)})
            groups.set(occurrence.date, items)
        }
        return groups
    }, [snapshot?.events, dates])
    const todoGroups = useMemo(() => {
        const groups = new Map<string, Todo[]>()
        for (const todo of snapshot?.todos ?? []) {
            if (!todo.dueDate) continue
            const items = groups.get(todo.dueDate) ?? []
            items.push(todo)
            groups.set(todo.dueDate, items)
        }
        return groups
    }, [snapshot?.todos])
    const allTodos = snapshot?.todos ?? []
    const visibleTodos = allTodos.filter(todo => completedVisible || !todo.completed)
        .sort((a, b) => Number(a.completed) - Number(b.completed) ||
            (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.createdAt.localeCompare(b.createdAt))

    function navigate(amount: number) {
        const next = shiftCalendarDate(date, 'month', amount)
        setDate(next)
        setSelectedDate(next)
    }

    function assign(id: string, day: string) {
        if (!canEdit || !accountKey || !calendarDate(day)) return
        void run(() => api.assignTodo(accountKey, id, day), () => {
            setAssigning(null)
            setSelectedDate(day)
        })
    }

    function dragStart(event: DragEvent, todo: Todo) {
        if (!canEdit || todo.completed) {
            event.preventDefault()
            return
        }
        event.dataTransfer.setData(todoMime, todo.id)
        event.dataTransfer.effectAllowed = 'move'
        setDragging(true)
    }

    function drop(event: DragEvent, day: string) {
        if (!event.dataTransfer.types.includes(todoMime)) return
        event.preventDefault()
        setDragDate(null)
        setDragging(false)
        const id = event.dataTransfer.getData(todoMime)
        if (id) assign(id, day)
    }

    function chooseDay(day: string) {
        if (locked || !calendarDate(day)) return
        setSelectedDate(day)
        if (assigning) assign(assigning, day)
    }

    function addTodo(event: FormEvent) {
        event.preventDefault()
        if (!canEdit || !accountKey || !quickTitle.trim()) return
        void run(() => api.saveTodo(accountKey, {
            title: quickTitle.trim(), notes: '', dueDate: '', dueTime: '23:59',
            reminderMinutes: snapshot!.todoReminder, completed: false
        }), () => setQuickTitle(''))
    }

    function openNewEvent(day = selectedDate) {
        if (!canEdit) return
        setError('')
        setEventDraft({
            title: '', startDate: day, endDate: day, startTime: '09:00', endTime: '10:00',
            allDay: true, reminderMinutes: snapshot!.calendarReminder, notes: '', location: ''
        })
    }

    function openAssistant() {
        if (!canEdit) return
        setError('')
        setPreferredDate(selectedDate)
        setAssistantText('')
        setDrafts([])
        setAssistantOpen(true)
    }

    const title = `${date.slice(0, 4)} 年 ${Number(date.slice(5, 7))} 月`
    const errorMessage = error && <p className="desktop-calendar-error" role="alert">{error}</p>

    return <section className={`desktop-calendar ${locked ? 'is-locked' : ''}`} aria-label="FduNav 桌面日历"
                    style={appearanceStyle(appearance)}>
        <header className="desktop-calendar-header">
            <div className="desktop-calendar-brand">
                {!locked && <button type="button" className="desktop-calendar-icon desktop-calendar-appearance-trigger"
                    title="外观设置" aria-label="外观设置" aria-expanded={!!appearanceDraft}
                    disabled={!snapshot || busy} onClick={() => {
                        setError('')
                        setAppearanceDraft(current => current ? null : {...snapshot!.settings.appearance})
                    }}><Icon name="settings"/></button>}
                <Icon name="calendar"/><strong>FduNav</strong><span>桌面日历</span>
            </div>
            <div className="desktop-calendar-window-actions">
                {locked ? <span className="desktop-calendar-lock-label">已锁定 · 从托盘解锁</span> : <>
                    <button type="button" className="desktop-calendar-button" disabled={!snapshot}
                        onClick={() => void api.setLocked(true).then(result => result.ok ? refresh() : setError(result.error))
                            .catch(() => setError('无法锁定桌面日历。'))}><Icon name="pin"/>锁定</button>
                    <button type="button" className="desktop-calendar-icon" title="隐藏桌面日历" aria-label="隐藏桌面日历"
                        onClick={() => void api.hide().then(result => {
                            if (!result.ok) setError(result.error)
                        }).catch(() => setError('无法隐藏桌面日历。'))}><Icon name="minimize"/></button>
                </>}
            </div>
        </header>
        {!locked && appearanceDraft && <form className="desktop-calendar-appearance-panel" aria-label="桌面日历外观设置"
            onKeyDown={event => {if (event.key === 'Escape' && !busy) setAppearanceDraft(null)}}
            onSubmit={event => {
                event.preventDefault()
                void run(() => api.setAppearance(appearanceDraft), settings => {
                    setSnapshot(current => current && {...current, settings})
                    setAppearanceDraft(null)
                })
            }}>
            <strong>外观设置</strong>
            <div className="desktop-calendar-appearance-label">
                <span>底色</span>
                <button type="button" className="desktop-calendar-button" disabled={busy}
                    aria-pressed={appearanceDraft.backgroundColor === null}
                    onClick={() => setAppearanceDraft({...appearanceDraft, backgroundColor: null})}>跟随主题</button>
            </div>
            <div className="desktop-calendar-swatches">
                {appearanceColors.map(item => <button type="button" key={item.color} className="desktop-calendar-swatch"
                    title={item.name} aria-label={item.name} aria-pressed={appearanceDraft.backgroundColor === item.color}
                    style={{backgroundColor: item.color}} disabled={busy}
                    onClick={() => setAppearanceDraft({...appearanceDraft, backgroundColor: item.color})}/>)}
                <label className="desktop-calendar-custom-color" title="自定义底色">
                    <input type="color" aria-label="自定义底色" disabled={busy}
                        value={appearanceDraft.backgroundColor ?? (snapshot?.theme === 'dark' ||
                            (snapshot?.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
                            ? '#1c1f27' : '#f8faff')}
                        onChange={event => setAppearanceDraft({...appearanceDraft, backgroundColor: event.target.value})}/>
                    <Icon name="plus"/>
                </label>
            </div>
            <label className="desktop-calendar-appearance-label" htmlFor="desktop-calendar-transparency">
                <span>背景透明度</span><strong>{100 - appearanceDraft.opacity}%</strong>
            </label>
            <input id="desktop-calendar-transparency" type="range" min={0} max={100} step={1}
                disabled={busy} value={100 - appearanceDraft.opacity}
                onChange={event => setAppearanceDraft({...appearanceDraft, opacity: 100 - Number(event.target.value)})}/>
            <div className="desktop-calendar-transparency-labels"><span>不透明</span><span>全透明</span></div>
            <div className="desktop-calendar-appearance-actions">
                <button type="button" className="desktop-calendar-button" disabled={busy}
                    onClick={() => setAppearanceDraft(defaultDesktopCalendarAppearance())}>恢复默认</button>
                <button type="button" className="desktop-calendar-button" disabled={busy}
                    onClick={() => {setAppearanceDraft(null); setError('')}}>取消</button>
                <button type="submit" className="primary-button" disabled={busy}>保存</button>
            </div>
        </form>}
        <div className="desktop-calendar-layout">
            <aside className="desktop-calendar-todos">
                <div className="desktop-calendar-sidebar-heading">
                    <div><span className="desktop-calendar-overline">待办清单</span><h2>待办 <span>{allTodos.filter(todo => !todo.completed).length}</span></h2></div>
                    {!locked && <button type="button" className="desktop-calendar-icon" title="显示或隐藏已完成待办"
                        aria-label="显示已完成待办" aria-pressed={completedVisible}
                        onClick={() => setCompletedVisible(value => !value)}><Icon name={completedVisible ? 'eye' : 'eye-off'}/></button>}
                </div>
                {!locked && <form className="desktop-calendar-quick" onSubmit={addTodo}>
                    <input placeholder="添加待办事项…" aria-label="新增待办名称" value={quickTitle} maxLength={200}
                        disabled={!canEdit} onChange={event => setQuickTitle(event.target.value)}/>
                    <button type="submit" className="desktop-calendar-icon" title="添加待办" aria-label="添加待办"
                        disabled={!canEdit || !quickTitle.trim()}><Icon name="plus"/></button>
                </form>}
                <div className="desktop-calendar-task-list">
                    {!accountKey && <p className="desktop-calendar-muted">{snapshot ? '请先在 FduNav 主窗口登录。' : '正在读取待办…'}</p>}
                    {!!accountKey && !visibleTodos.length && <p className="desktop-calendar-muted">暂无待办</p>}
                    {visibleTodos.map(todo => <article key={todo.id}
                        className={`desktop-calendar-task ${todo.completed ? 'is-completed' : ''} ${assigning === todo.id ? 'is-assigning' : ''}`}
                        draggable={canEdit && !todo.completed} onDragStart={event => dragStart(event, todo)}
                        onDragEnd={() => {setDragging(false); setDragDate(null)}}>
                        <input type="checkbox" aria-label={`完成 ${todo.title}`} checked={todo.completed} disabled={!canEdit}
                            onChange={event => accountKey && void run(() => api.completeTodo(accountKey, todo.id, event.target.checked))}/>
                        <button type="button" className="desktop-calendar-task-title" disabled={locked || !canEdit}
                            onClick={() => {setError(''); setTodoDraft({...todo})}}>
                            <strong>{todo.title}</strong><small>{todo.dueDate ? `${todo.dueDate.slice(5)} · ${todo.dueTime}` : '未安排日期'}</small>
                        </button>
                        {!locked && !todo.completed && <button type="button" className="desktop-calendar-icon desktop-calendar-assign"
                            title="选择日期" aria-label={`为 ${todo.title} 选择日期`} disabled={!canEdit}
                            aria-pressed={assigning === todo.id} onClick={() => setAssigning(current => current === todo.id ? null : todo.id)}>
                            <Icon name="calendar"/></button>}
                    </article>)}
                </div>
                {!locked && <div className="desktop-calendar-sidebar-footer">
                    <span>{assigning ? '点击右侧日期安排待办' : '拖拽待办到右侧日期进行安排'}</span>
                    <button type="button" className="desktop-calendar-button desktop-calendar-ai" disabled={!canEdit || !snapshot?.llmEnabled}
                        title={snapshot?.llmEnabled ? '从文本提取日程' : '请先启用并配置 LLM'} onClick={openAssistant}>
                        <Icon name="sparkles"/>AI 日程整理
                    </button>
                </div>}
            </aside>
            <main className="desktop-calendar-month">
                <div className="desktop-calendar-month-toolbar">
                    <div className="desktop-calendar-month-title">
                        <h1>{title}</h1><span>{today === selectedDate ? '今天' : selectedDate}</span>
                    </div>
                    {!locked && <div className="desktop-calendar-month-actions">
                        <button type="button" className="desktop-calendar-icon is-previous" aria-label="上个月" title="上个月"
                            disabled={date === '1900-01-01'} onClick={() => navigate(-1)}><Icon name="chevron"/></button>
                        <button type="button" className="desktop-calendar-button" onClick={() => {setDate(today); setSelectedDate(today)}}>今天</button>
                        <button type="button" className="desktop-calendar-icon" aria-label="下个月" title="下个月"
                            disabled={date === '2100-12-31'} onClick={() => navigate(1)}><Icon name="chevron"/></button>
                        <button type="button" className="desktop-calendar-button" disabled={!canEdit} onClick={() => openNewEvent()}>
                            <Icon name="plus"/>日程</button>
                    </div>}
                </div>
                <div className="desktop-calendar-weekdays">{calendarWeekdays.map(day => <span key={day}>{day}</span>)}</div>
                <div className={`desktop-calendar-grid ${dragging || assigning ? 'is-assigning' : ''}`}>
                    {dates.map(day => <div key={day}
                        className={`desktop-calendar-day ${day.slice(0, 7) !== date.slice(0, 7) ? 'is-outside' : ''} ${day === today ? 'is-today' : ''} ${day === selectedDate ? 'is-selected' : ''} ${dragDate === day ? 'is-drop-target' : ''}`}
                        onDragOver={event => {
                            if (canEdit && calendarDate(day) && event.dataTransfer.types.includes(todoMime)) {
                                event.preventDefault()
                                event.dataTransfer.dropEffect = 'move'
                                setDragDate(day)
                            }
                        }} onDragLeave={event => {
                            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                                setDragDate(current => current === day ? null : current)
                            }
                        }} onDrop={event => drop(event, day)}>
                        <button type="button" className="desktop-calendar-day-number" disabled={locked || !calendarDate(day)}
                            aria-label={day} onClick={() => chooseDay(day)} onDoubleClick={() => {if (!assigning) openNewEvent(day)}}>
                            <strong>{Number(day.slice(8))}</strong><small>{lunarDate(day)}</small>
                        </button>
                        <div className="desktop-calendar-day-items">
                            {(occurrenceGroups.get(day) ?? []).map(({event, time}) => <button type="button" key={event.id}
                                className="desktop-calendar-event" disabled={!canEdit} title={`${event.title}${event.location ? ' · ' + event.location : ''}`}
                                onClick={() => {setError(''); setEventDraft({...event})}}>
                                {time && <span>{time}</span>}{event.title}
                            </button>)}
                            {(todoGroups.get(day) ?? []).map(todo => <button type="button" key={todo.id}
                                className={`desktop-calendar-scheduled ${todo.completed ? 'is-completed' : ''}`}
                                draggable={canEdit && !todo.completed} disabled={!canEdit} title={`${todo.dueTime} · ${todo.title}`}
                                onDragStart={event => dragStart(event, todo)} onDragEnd={() => {setDragging(false); setDragDate(null)}}
                                onClick={() => {setError(''); setTodoDraft({...todo})}}>
                                <span className="desktop-calendar-todo-dot"/>{todo.title}
                            </button>)}
                        </div>
                    </div>)}
                </div>
                <div className="desktop-calendar-legend"><span><i/> 日程</span><span><i/> 待办</span>
                    <span>{locked ? '只读模式' : '双击日期新建日程'}</span></div>
            </main>
        </div>
        {error && !todoDraft && !eventDraft && !assistantOpen && !locked && errorMessage}
        {!locked && todoDraft && accountKey && <TodoDialog draft={todoDraft} busy={busy} error={error} onChange={setTodoDraft}
            onClose={() => setTodoDraft(null)} onSave={() => void run(() => api.saveTodo(accountKey, todoDraft), () => setTodoDraft(null))}
            onRemove={todoDraft.id ? () => {
                void run(() => api.removeTodo(accountKey, todoDraft.id!), () => setTodoDraft(null))
            } : undefined}/>}
        {!locked && eventDraft && accountKey && <Modal title={eventDraft.id ? '编辑日程' : '新建日程'} busy={busy} onClose={() => setEventDraft(null)}>
            <form className="calendar-event-form" onSubmit={event => {
                event.preventDefault()
                void run(() => api.saveEvent(accountKey, eventDraft), () => setEventDraft(null))
            }}>
                <EventFields draft={eventDraft} change={setEventDraft} disabled={busy}/>
                {errorMessage}
                <div className="calendar-dialog-actions">
                    {eventDraft.id && <button type="button" className="secondary-button calendar-delete" disabled={busy}
                        onClick={() => {
                            if (confirmEventRemove) void run(() => api.removeEvent(accountKey, eventDraft.id!), () => setEventDraft(null))
                            else setConfirmEventRemove(true)
                        }}>{confirmEventRemove ? '确认删除' : '删除'}</button>}
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => setEventDraft(null)}>取消</button>
                    <button type="submit" className="primary-button" disabled={busy}>保存</button>
                </div>
            </form>
        </Modal>}
        {!locked && assistantOpen && accountKey && <Modal title="AI 日程整理" busy={busy} onClose={() => setAssistantOpen(false)}>
            <form className="calendar-event-form" onSubmit={event => {
                event.preventDefault()
                if (!assistantText.trim()) return
                void run(() => api.summarize(accountKey, assistantText, preferredDate),
                    events => setDrafts(events.map(event => ({event, selected: true}))))
            }}>
                <p className="desktop-calendar-muted">粘贴通知、聊天记录或计划。文本将发送给已配置的模型，日程在确认后添加。</p>
                <label>待整理文本<textarea rows={5} required maxLength={12000} value={assistantText} disabled={busy}
                    placeholder="例如：下周一下午 2 点组会，周三交课程报告…" onChange={event => {
                        setAssistantText(event.target.value); setDrafts([])
                    }}/></label>
                <label>未注明日期的事项安排至<input type="date" value={preferredDate} min="1900-01-01" max="2100-12-31" required
                    disabled={busy} onChange={event => {setPreferredDate(event.target.value); setDrafts([])}}/></label>
                <button type="submit" className="secondary-button" disabled={busy || !assistantText.trim()}>
                    {busy ? '正在处理…' : '提取日程'}
                </button>
            </form>
            {drafts.length > 0 && <div className="desktop-calendar-drafts">
                <strong>确认日程草稿（{drafts.filter(draft => draft.selected).length}/{drafts.length}）</strong>
                {drafts.map((draft, index) => <div className="desktop-calendar-draft" key={index}>
                    <label className="desktop-calendar-check"><input type="checkbox" checked={draft.selected} disabled={busy}
                        onChange={event => setDrafts(items => items.map((item, i) => i === index ? {...item, selected: event.target.checked} : item))}/>添加此日程</label>
                    <div className="calendar-event-form">
                        <EventFields draft={draft.event} disabled={busy || !draft.selected} compact
                            change={event => setDrafts(items => items.map((item, i) => i === index ? {...item, event} : item))}/>
                    </div>
                </div>)}
                <button type="button" className="primary-button" disabled={busy || !drafts.some(draft => draft.selected)}
                    onClick={() => void run(() => api.addEvents(accountKey, drafts.filter(draft => draft.selected).map(draft => draft.event)),
                        events => {
                            if (events[0]) {setDate(events[0].startDate); setSelectedDate(events[0].startDate)}
                            setAssistantOpen(false); setDrafts([])
                        })}>确认添加到日历</button>
            </div>}
            {errorMessage}
        </Modal>}
    </section>
}
