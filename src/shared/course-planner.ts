import type {Timetable} from './timetable'

export interface Meeting { day: number; start: number; end: number; weeks: number[]; room: string }
export interface Lesson {
    id: string; course: string; name: string; code: string; teacher: string; meetings: Meeting[]; incomplete: boolean
    /** 当前已选人数与该教学班的容量，学校接口未提供时为空。 */
    enrolled?: number; capacity?: number
}
export interface CourseBatch { id: string; label: string; lessons: Lesson[]; selected: Lesson[] }

export function mergeMeetings(meetings: Meeting[]): Meeting[] {
    const slots = new Map<string, Meeting>()
    for (const meeting of meetings) {
        const key=JSON.stringify([meeting.day,meeting.start,meeting.end,meeting.room])
        const old=slots.get(key)
        const weeks=old ? (!old.weeks.length||!meeting.weeks.length ? [] : [...old.weeks,...meeting.weeks]) : meeting.weeks
        slots.set(key,{...meeting,weeks:[...new Set(weeks)].sort((a,b)=>a-b)})
    }
    const merged: Meeting[] = []
    const ordered=[...slots.values()].sort((a,b)=>a.day-b.day||a.start-b.start||a.end-b.end)
    for (const meeting of ordered) {
        const previous=merged.find(m=>m.day===meeting.day&&m.room===meeting.room&&m.end+1>=meeting.start&&JSON.stringify(m.weeks)===JSON.stringify(meeting.weeks))
        if (previous) previous.end=Math.max(previous.end,meeting.end)
        else merged.push({...meeting})
    }
    return merged
}

export const normalizeLessons = (lessons: Lesson[]) => lessons.map(l=>({...l,meetings:mergeMeetings(l.meetings)}))

export function fromTimetable(table: Timetable): Lesson[] {
    const lessons = new Map<string, Lesson>()
    for (const item of table.courses) {
        const id = item.lessonId ?? item.id
        const lesson = lessons.get(id) ?? {id, course: id, name: item.name, code: '', teacher: item.teachers.join('、'), meetings: [] as Meeting[], incomplete: false}
        lesson.meetings.push({day: item.weekday, start: item.startUnit, end: item.endUnit, weeks: item.weeks, room: item.room})
        lessons.set(id, lesson)
    }
    return normalizeLessons([...lessons.values()])
}

export function addToPlan(current: Lesson[], candidate: Lesson) {
    return [...current.filter(old => old.course !== candidate.course), candidate]
}

export function conflicts(a: Lesson, b: Lesson) {
    const hits: {day: number; start: number; end: number; weeks: number[]; uncertain: boolean}[] = []
    for (const x of a.meetings) for (const y of b.meetings) {
        const start = Math.max(x.start,y.start), end = Math.min(x.end,y.end)
        if (x.day !== y.day || start > end) continue
        const weeks = x.weeks.filter(w => y.weeks.includes(w))
        const uncertain = !x.weeks.length || !y.weeks.length
        if (uncertain || weeks.length) hits.push({day:x.day,start,end,weeks,uncertain})
    }
    return hits
}

export function weekText(weeks: number[]) {
    if (!weeks.length) return '周次待定'
    const result: string[] = []
    for (let i = 0; i < weeks.length; i++) {
        const first = weeks[i]
        while (weeks[i+1] === weeks[i]+1) i++
        result.push(first === weeks[i] ? String(first) : first + '–' + weeks[i])
    }
    return '第' + result.join('、') + '周'
}
