import type {Lesson, Meeting} from '../shared/course-planner'

type Row = Record<string, unknown>
const obj = (x: unknown): Row => x && typeof x === 'object' ? x as Row : {}
const list = (x: unknown): unknown[] => Array.isArray(x) ? x : []
const str = (x: unknown) => typeof x === 'string' || typeof x === 'number' ? String(x) : ''
const label = (x: unknown) => str(obj(x).nameZh) || str(obj(x).name) || str(x)

export function parseLessons(rows: unknown[], selected: boolean): Lesson[] {
    const result = new Map<string, Lesson>()
    for (const raw of rows) {
        const outer = obj(raw), row = obj(outer.lesson ?? raw), course = obj(row.course)
        const lessonId = str(row.id), name = label(course) || label(row)
        if (!lessonId || !name) throw new Error('学校教学班数据格式已变化。')
        const groups = list(row.scheduleGroups).map(obj)
        const common = groups.filter(g => g.default === true)
        const branches = groups.filter(g => g.default !== true)
        const groupId = str(outer.scheduleGroupAssoc ?? row.scheduleGroupAssoc)
        const choices = selected && groupId ? branches.filter(g => str(g.id) === groupId) : branches
        // A selected class with an unknown subgroup must not appear as several selected classes.
        const variants = selected && choices.length !== 1 ? [undefined] : choices.length ? choices : [undefined]
        for (const group of variants) {
            const meetings: Meeting[] = []
            let incomplete = selected && branches.length > 0 && !group
            const schedules = groups.length ? [...common,...(group ? [group] : [])].flatMap(g => list(g.schedules)) : list(row.schedules)
            for (const rawMeeting of schedules) {
                const m = obj(rawMeeting)
                const day = Number(m.weekday), start = Number(m.startUnit), end = Number(m.endUnit)
                if (![day,start,end].every(Number.isInteger) || day<1 || day>7 || start<1 || end<start || end>15) { incomplete=true; continue }
                const weekValues = m.weekIndices ?? m.weekIndexes ?? m.weeks ?? m.weekIndex
                const weeks = [...new Set((Array.isArray(weekValues) ? weekValues : [weekValues]).map(Number)
                    .filter(n => Number.isInteger(n) && n>=1 && n<=60))].sort((a,b)=>a-b)
                meetings.push({day,start,end,weeks,room: label(m.room) || str(m.roomName) || list(m.rooms).map(label).join('、')})
            }
            const id = group ? lessonId + ':' + str(group.id) : lessonId
            result.set(id,{id,course:str(course.id) || str(row.courseId) || str(course.code) || lessonId, name,
                code:[str(row.code),group && branches.length>1 ? '组' + str(group.no ?? group.id) : ''].filter(Boolean).join(' · '),
                teacher:list(row.teachers).map(label).filter(Boolean).join('、'),meetings,incomplete:incomplete || !meetings.length})
        }
    }
    return [...result.values()]
}
