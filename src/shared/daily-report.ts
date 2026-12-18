import type {Result} from './accounts'
import type {CalendarEvent, CalendarEventInput} from './calendar'
import type {Todo, TodoInput} from './todos'
import type {NoticeRef} from './notices'
import {dateAfter, validDate} from './timetable.ts'

export const dailySources = {
    calendar: '日历', todos: '待办', notices: '通知', mail: '邮箱',
    weather: '天气', card: '校园卡', library: '图书馆', plugins: '插件'
} as const
export type DailySource = keyof typeof dailySources

export interface DailySettings {
    sources: DailySource[]
}

export function mergeDailySources(previous: readonly DailySource[], draft: readonly DailySource[], latest: readonly DailySource[]) {
    return (Object.keys(dailySources) as DailySource[]).filter(key => {
        const selected = draft.includes(key)
        return selected === previous.includes(key) ? latest.includes(key) : selected
    })
}

export const defaultDailySettings: DailySettings = {
    sources: ['calendar', 'todos', 'notices', 'mail', 'weather', 'card', 'library']
}

export interface Citation {
    label: string;
    evidence?: string;
    notice?: NoticeRef;
    mailId?: string
}

export interface DailyItem {
    id: string;
    kind: 'event' | 'todo' | 'news';
    title: string;
    date: string;
    time: string;
    end: string;
    place: string;
    citations: Citation[];
    candidateIds: string[];
    expiresAtDeadline?: boolean;
    course?: boolean;
    allDay?: boolean;
    todo?: Todo;
    event?: CalendarEvent;
    conflict?: boolean;
    sourceConflict?: boolean
}

export interface Advice {
    text: string;
    itemId: string;
    action: string
}

export interface DailyReport {
    date: string;
    generated: string;
    items: DailyItem[];
    overview: string;
    advice: Advice[];
    statuses: string[];
    aiError: string
}

export interface DailyView {
    report: DailyReport | null;
    dates: string[];
    ignored: DailyItem[];
    progress: string
}

export interface DailyAPI {
    view(date?: string): Promise<Result<DailyView>>

    onChanged(callback: () => void): () => void

    settings(): Promise<Result<DailySettings>>

    configure(value: DailySettings & { previousSources?: DailySource[] }): Promise<Result<null>>

    generate(): Promise<Result<null>>

    cancel(): Promise<Result<null>>

    decide(input: { ids: string[]; state: 'ignored' | 'pending' }): Promise<Result<null>>

    confirm(input: {
        ids: string[];
        kind: 'event' | 'todo';
        draft: CalendarEventInput | TodoInput
    }): Promise<Result<null>>
}

const clock = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

export function parseExtraction(raw: unknown, source: Citation, body: string): Omit<DailyItem, 'id'>[] {
    if (!Array.isArray(raw)) throw new Error('事项提取格式无效。')
    return raw.map(v => {
        if (!v || !['event', 'todo', 'news'].includes(v.kind) || typeof v.title !== 'string' || !v.title.trim() ||
            typeof v.evidence !== 'string' || !v.evidence.trim() || !body.includes(v.evidence) ||
            (v.date !== undefined && v.date !== '' && !validDate(v.date)) ||
            (v.time !== undefined && v.time !== '' && !clock(v.time)) ||
            (v.end !== undefined && v.end !== '' && !clock(v.end)))
            throw new Error('事项缺少有效的原文依据或时间。')
        return {
            kind: v.kind,
            title: v.title.trim().slice(0, 200),
            date: v.date || '',
            time: v.kind === 'todo' && v.end ? v.end : v.time || '',
            end: v.kind === 'todo' ? '' : v.end || '',
            expiresAtDeadline: v.kind === 'todo' && v.expiresAtDeadline === true && !!v.date,
            place: typeof v.place === 'string' ? v.place.slice(0, 500) : '',
            citations: [{...source, evidence: v.evidence.slice(0, 1000)}],
            candidateIds: []
        }
    })
}

export function dailyEndDate(item: DailyItem) {
    return item.kind === 'event' && item.date && item.time && item.end && item.end < item.time
        ? dateAfter(item.date, 1) : item.date
}

function citationKey(c: Citation) {
    return c.notice ? JSON.stringify([c.notice.sourceId, c.notice.url]) : c.mailId ?? c.label
}

export function mergeItems(items: DailyItem[]): DailyItem[] {
    const groups = new Map<string, DailyItem[]>()
    const rows: DailyItem[] = []
    for (const item of items) {
        const key = JSON.stringify([item.kind, item.title.trim(), item.date, item.time, item.end, item.place])
        const matches = groups.get(key) ?? []
        const other = item.candidateIds.length && item.date && item.kind !== 'news' && matches.length === 1 ? matches[0] : null
        if (other) {
            other.citations.push(...item.citations)
            if (!other.todo && !other.event && !other.course) other.candidateIds.push(...item.candidateIds)
        } else {
            const row = {...item, citations: [...item.citations], candidateIds: [...item.candidateIds]}
            rows.push(row)
            matches.push(row)
            groups.set(key, matches)
        }
    }
    const versions = new Map<string, DailyItem[]>()
    for (const row of rows.filter(r => r.kind !== 'news' && r.date)) {
        const key = JSON.stringify([row.kind, row.title, row.date])
        const related = versions.get(key) ?? []
        for (const previous of related) {
            const differentTimes = (previous.time && row.time && previous.time !== row.time) ||
                (previous.end && row.end && previous.end !== row.end)
            if (differentTimes && (previous.candidateIds.length || row.candidateIds.length) &&
                previous.citations.some(c => row.citations.some(other => citationKey(other) !== citationKey(c)))) {
                previous.sourceConflict = row.sourceConflict = true
            }
        }
        related.push(row)
        versions.set(key, related)
    }
    const intervals = rows.filter(row => row.kind === 'event' && row.date && row.time && row.end && row.time !== row.end)
        .map(row => ({row, start: row.date + 'T' + row.time, end: dailyEndDate(row) + 'T' + row.end}))
        .sort((a, b) => a.start.localeCompare(b.start))
    let longest: typeof intervals[number] | undefined
    for (const interval of intervals) {
        interval.row.conflict = !!longest && longest.end > interval.start
        if (interval.row.conflict && longest) longest.row.conflict = true
        if (!longest || interval.end > longest.end) longest = interval
    }
    return rows.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') ||
        (a.time || (a.allDay ? '' : '99')).localeCompare(b.time || (b.allDay ? '' : '99')) || a.title.localeCompare(b.title, 'zh-CN'))
}
