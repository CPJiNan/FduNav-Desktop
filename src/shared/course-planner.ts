import type {Timetable} from './timetable'

export interface Meeting { day: number; start: number; end: number; weeks: number[]; room: string }
export interface Lesson {
    id: string; course: string; name: string; code: string; teacher: string; meetings: Meeting[]; incomplete: boolean
}
export interface CourseBatch { id: string; label: string; lessons: Lesson[]; selected: Lesson[] }

export function fromTimetable(table: Timetable): Lesson[] {
    const lessons = new Map<string, Lesson>()
    for (const item of table.courses) {
        const id = item.lessonId ?? item.id
        const lesson = lessons.get(id) ?? {id, course: id, name: item.name, code: '', teacher: item.teachers.join('、'), meetings: [] as Meeting[], incomplete: false}
        lesson.meetings.push({day: item.weekday, start: item.startUnit, end: item.endUnit, weeks: item.weeks, room: item.room})
        lessons.set(id, lesson)
    }
    return [...lessons.values()]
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
