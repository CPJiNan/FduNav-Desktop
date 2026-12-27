import {widgetNames} from './widget-names'
import {type CalendarOccurrence, timeLabel} from '../../shared/calendar'
import {Icon} from './Icon'
import {DashboardSkeleton} from './DashboardSkeleton'
import './styles/agenda.css'

type AgendaProps = {
    items: CalendarOccurrence[]
    minute: number
    loading: boolean
    error: string
    open: () => void
}

export function DashboardAgenda({items, minute, loading, error, open}: AgendaProps) {
    const upcoming = items.find(item => !item.allDay && item.startMinute > minute)
    return <div className="day-agenda">
        <div className="dashboard-widget-heading">
            <h2>{widgetNames.agenda}{!loading && !error && <span className="dashboard-count">{items.length} 项</span>}</h2>
            <button type="button" onClick={open}>日历<Icon name="chevron"/></button>
        </div>
        {error && <p className="dashboard-error" role="alert">{error}</p>}
        {loading && <DashboardSkeleton label="读取日程" rows={3}/>}
        {!loading && !items.length && !error && <p className="dashboard-empty">今天暂无安排</p>}
        {items.length > 0 && <ol className="day-timeline">
            {items.map(item => {
                const past = !item.allDay && item.endMinute <= minute
                const active = !item.allDay && !past && item.startMinute <= minute
                const status = active ? '进行中' : item === upcoming
                    ? item.startMinute - minute < 60 ? (item.startMinute - minute) + ' 分钟后' : '下一项'
                    : ''
                const place = item.location?.trim()
                const teachers = item.course?.teachers.filter(name => name.trim()).join('、')
                return <li key={item.key} data-state={active ? 'active' : past ? 'past' : 'future'}
                           data-kind={item.course ? 'course' : 'event'}>
                    <button type="button" className="agenda-row" onClick={open}>
                        <span className="agenda-body">
                            <strong>{item.title}</strong>
                            {(place || teachers) && <span className="agenda-meta">
                                {place && <span><Icon name="map-pin"/><span className="sr-only">地点：</span>{place}</span>}
                                {teachers && <span><Icon name="user"/><span className="sr-only">教师：</span>{teachers}</span>}
                            </span>}
                        </span>
                        <span className="agenda-tail">
                            <span className="agenda-time">{item.allDay ? '全天' :
                                timeLabel(item.startMinute) + ' – ' + timeLabel(item.endMinute)}</span>
                            {status && <span className="agenda-status">
                                {active && <svg viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth="2" fill="none">
                                    <circle cx="8" cy="8" r="6" opacity=".2"/>
                                    <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray="100" strokeLinecap="round"
                                            strokeDashoffset={100 * (item.endMinute - minute) / (item.endMinute - item.startMinute)}/>
                                </svg>}
                                {status}
                            </span>}
                            {past && <span className="sr-only">已结束</span>}
                        </span>
                    </button>
                </li>
            })}
        </ol>}
    </div>
}
