import type {Lesson, Meeting} from '../shared/course-planner'

type Row = Record<string, unknown>
const obj = (x: unknown): Row => x && typeof x === 'object' ? x as Row : {}
const list = (x: unknown): unknown[] => Array.isArray(x) ? x : []
const str = (x: unknown) => typeof x === 'string' || typeof x === 'number' ? String(x) : ''
const label = (x: unknown) => str(obj(x).nameZh) || str(obj(x).name) || str(x)
const labels = (value: unknown) => Array.isArray(value) ? value.map(label).filter(Boolean).join('、') : label(value)
const encodedCount = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.round(value)
    if (typeof value !== 'string') return undefined
    const match = value.trim().match(/^(\d+)(?:-|$)/)
    return match ? Number(match[1]) : undefined
}
const count = (row: Row, keys: string[]) => {
    for (const key of keys) {
        const value = row[key]
        const number = encodedCount(value) ?? (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : NaN)
        if (Number.isFinite(number) && number >= 0 && number <= 1_000_000) return Math.round(number)
    }
    return undefined
}

export function parseLessons(rows: unknown[], selected: boolean, stdCounts: Record<string, unknown> = {}): Lesson[] {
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
            const groupTeacherValue = group && (group.teachers ?? group.teacher ?? group.teacherName ?? group.teacherNames ?? group.instructor ?? group.instructors)
            const teacher = groupTeacherValue ? labels(groupTeacherValue) || labels(row.teachers) : labels(row.teachers)
            const enrolledKeys = ['stdCount','selectedCount','selectedNum','selectedNumber','selectCount','selectNum','selectNumber','enrolledCount','enrollCount','enrollNumber','currentCount','currentNum','studentCount','studentNum','numberOfStudents','chooseCount','chooseNum']
            const capacityKeys = ['capacity','maxCount','maxNum','maxNumber','maxStudent','maxStudents','maxNumberOfStudents','maxSelectCount','studentLimit','limitCount','limitNum','selectLimit','quota','planCount']
            const groupEnrolled = groups.map(item => count(item,enrolledKeys)).find(value => value !== undefined)
            const groupCapacity = groups.map(item => count(item,capacityKeys)).find(value => value !== undefined)
            const liveCount = encodedCount(stdCounts[lessonId])
            const enrolled = liveCount ?? count(outer,enrolledKeys) ?? count(row,enrolledKeys) ?? count(course,enrolledKeys) ?? count(group ?? {},enrolledKeys) ?? groupEnrolled
            const capacity = count(outer,capacityKeys) ?? count(row,capacityKeys) ?? count(course,capacityKeys) ?? count(group ?? {},capacityKeys) ?? groupCapacity
            result.set(id,{id,course:str(course.id) || str(row.courseId) || str(course.code) || lessonId, name,
                code:[str(row.code),group && branches.length>1 ? '组' + str(group.no ?? group.id) : ''].filter(Boolean).join(' · '),
                teacher,meetings,incomplete:incomplete || !meetings.length,
                ...(enrolled === undefined ? {} : {enrolled}), ...(capacity === undefined ? {} : {capacity})})
        }
    }
    return [...result.values()]
}
