import type {Result, Theme} from '../../../src/shared/accounts'
import {type CalendarEvent, type CalendarEventInput, validateCalendarEvent} from '../../../src/shared/calendar'
import type {CalendarReminderMinutes} from '../../../src/shared/calendar-reminders'
import type {Todo, TodoInput} from '../../../src/shared/todos'

export interface DesktopCalendarBounds {
    x: number
    y: number
    width: number
    height: number
}

export interface DesktopCalendarAppearance {
    backgroundColor: string | null
    opacity: number
}

export interface DesktopCalendarSettings {
    visible: boolean
    locked: boolean
    bounds: DesktopCalendarBounds | null
    appearance: DesktopCalendarAppearance
}

export interface DesktopCalendarSnapshot {
    settings: DesktopCalendarSettings
    accountKey: string | null
    theme: Theme
    todos: Todo[]
    events: CalendarEvent[]
    todoReminder: CalendarReminderMinutes
    calendarReminder: CalendarReminderMinutes
    llmEnabled: boolean
}

export interface DesktopCalendarAPI {
    widget: boolean
    getSettings(): Promise<Result<DesktopCalendarSettings>>
    show(): Promise<Result<DesktopCalendarSettings>>
    hide(): Promise<Result<DesktopCalendarSettings>>
    setLocked(locked: boolean): Promise<Result<DesktopCalendarSettings>>
    setAppearance(appearance: DesktopCalendarAppearance): Promise<Result<DesktopCalendarSettings>>
    snapshot(): Promise<Result<DesktopCalendarSnapshot>>
    saveTodo(accountKey: string, input: TodoInput): Promise<Result<Todo>>
    assignTodo(accountKey: string, id: string, date: string): Promise<Result<Todo>>
    completeTodo(accountKey: string, id: string, completed: boolean): Promise<Result<Todo>>
    removeTodo(accountKey: string, id: string): Promise<Result<null>>
    saveEvent(accountKey: string, input: CalendarEventInput): Promise<Result<CalendarEvent>>
    removeEvent(accountKey: string, id: string): Promise<Result<null>>
    summarize(accountKey: string, text: string, preferredDate: string): Promise<Result<CalendarEventInput[]>>
    addEvents(accountKey: string, events: CalendarEventInput[]): Promise<Result<CalendarEvent[]>>
    onChanged(callback: () => void): () => void
}

export const defaultDesktopCalendarAppearance = (): DesktopCalendarAppearance => ({backgroundColor: null, opacity: 85})

export const defaultDesktopCalendarSettings = (): DesktopCalendarSettings => ({
    visible: false, locked: false, bounds: null, appearance: defaultDesktopCalendarAppearance()
})

export function validateDesktopCalendarAppearance(value: unknown): Result<DesktopCalendarAppearance> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {ok: false, error: '外观设置无效。'}
    const data = value as Record<string, unknown>
    if (data.backgroundColor !== null && (typeof data.backgroundColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(data.backgroundColor))) {
        return {ok: false, error: '请选择有效的底色。'}
    }
    if (typeof data.opacity !== 'number' || !Number.isSafeInteger(data.opacity) || data.opacity < 0 || data.opacity > 100) {
        return {ok: false, error: '透明度须为 0–100 的整数。'}
    }
    return {ok: true, data: {backgroundColor: data.backgroundColor?.toLowerCase() ?? null, opacity: data.opacity}}
}

export function normalizeDesktopCalendarSettings(value: unknown): DesktopCalendarSettings {
    const defaults = defaultDesktopCalendarSettings()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults
    const data = value as Record<string, unknown>
    const bounds = data.bounds as DesktopCalendarBounds | null | undefined
    const appearance = validateDesktopCalendarAppearance(data.appearance)
    return {
        visible: data.visible === true,
        locked: data.locked === true,
        bounds: bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) &&
            bounds.width >= 480 && bounds.height >= 360 && bounds.width <= 8192 && bounds.height <= 8192
            ? {x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height} : null,
        appearance: appearance.ok ? appearance.data : defaults.appearance
    }
}

export function calendarDrafts(value: unknown, reminderMinutes: CalendarReminderMinutes): CalendarEventInput[] {
    if (!Array.isArray(value) || !value.length || value.length > 12) throw new Error('请提供 1–12 条有效的日程。')
    return value.map((item: unknown) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('日程格式无效。')
        const raw = item as Record<string, unknown>
        const result = validateCalendarEvent({
            ...raw, id: undefined, reminderMinutes
        })
        if (!result.ok) throw new Error(result.error)
        return result.data
    })
}
