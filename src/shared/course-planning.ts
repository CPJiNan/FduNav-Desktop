import type {Result} from './accounts'

export const academicHomeUrl = 'https://fdjwgl.fudan.edu.cn/student/home'
export type StudyStatus = 'passed' | 'in-progress' | 'not-taken' | 'unknown'
export const studyStatusLabels: Record<StudyStatus, string> = {
    passed: '已通过', 'in-progress': '在修', 'not-taken': '未完成', unknown: '修读状态待核实',
}
export interface PlanCourse {
    code: string
    name: string
    module: string
    credits: number | null
    nature: string
    status: StudyStatus
    suggestedTerm: string
    teachers: string
}
export interface CreditRequirement {
    name: string
    required: number
    completed: number | null
}
export interface StudyPlan {
    title: string
    sourceUrl: string
    source: 'synced' | 'pasted'
    updatedAt: string
    courses: PlanCourse[]
    requirements: CreditRequirement[]
    warnings: string[]
}
export interface PlanningState {
    plan: StudyPlan | null
    selectedCodes: string[]
    targetCredits: number
}
export interface PlanningSelection {
    selectedCodes: string[]
    targetCredits: number
}
export interface CourseGroupSummary {
    id: number
    name: string
    code: string | null
    department: string | null
    credits: string | null
    weekHour: number | null
    courseCount: number | null
    reviewCount: number | null
    teachers: string[]
}
export interface CourseReviewItem {
    courseGroupId: number
    courseId: number
    reviewId: number
    courseCode: string | null
    courseName: string | null
    teachers: string
    term: string
    title: string
    content: string
    rank: string
    helpful: number
    timeCreated: string | null
    truncated: boolean
    redacted: boolean
}
export interface CourseSearchPage {results: CourseGroupSummary[]; notice: string}
export interface CourseReviewPage {
    group: CourseGroupSummary
    results: CourseReviewItem[]
    offset: number
    limit: number
    rawCount: number
    totalCount: number
    availableTeachers?: string[]
    nextOffset: number | null
    complete: false
    notice: string
}
export interface CoursePlanningAPI {
    get(): Promise<Result<PlanningState>>
    sync(): Promise<Result<PlanningState>>
    importText(text: string): Promise<Result<PlanningState>>
    saveSelection(input: PlanningSelection): Promise<Result<PlanningState>>
    openSource(): Promise<Result<void>>
    searchReviews(query: string): Promise<Result<CourseSearchPage>>
    readReviews(input: {groupId: number; offset?: number}): Promise<Result<CourseReviewPage>>
}

export function isRequiredCourse(course: PlanCourse): boolean {
    return /必修/.test(course.nature) && !/非必修/.test(course.nature)
}

/** Unknown credits stay unknown; callers must show the missing count. */
export function selectionCredits(courses: PlanCourse[], selectedCodes: string[]) {
    const selected = new Set(selectedCodes)
    return courses.filter(course => selected.has(course.code)).reduce((sum, course) => ({
        known: Math.round((sum.known + (course.credits ?? 0)) * 100) / 100,
        unknown: sum.unknown + (course.credits === null ? 1 : 0),
    }), {known: 0, unknown: 0})
}

export function prioritizeCourses(courses: PlanCourse[]): PlanCourse[] {
    const priority = (course: PlanCourse) => course.status === 'not-taken' ? (isRequiredCourse(course) ? 0 : 1)
        : course.status === 'unknown' ? 2 : course.status === 'in-progress' ? 3 : 4
    return [...courses].sort((a, b) => priority(a) - priority(b) || a.module.localeCompare(b.module, 'zh-CN') || a.code.localeCompare(b.code))
}
