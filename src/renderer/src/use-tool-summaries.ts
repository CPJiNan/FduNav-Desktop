import {useEffect, useState} from 'react'
import {calendarOccurrences, localToday} from '../../shared/calendar'
import type {SidebarItemId} from '../../shared/general-settings'

type Summaries = Partial<Record<SidebarItemId, string>>

export function useToolSummaries(open: boolean, username?: string | null) {
    const [data, setData] = useState<Summaries>({})
    useEffect(() => {
        setData({})
        if (!open || !username) return
        let active = true
        function show(id: SidebarItemId, label: string) {
            if (active) setData(previous => ({...previous, [id]: label}))
        }
        const today = localToday()
        void window.fdunav?.host.mail?.accounts().then(result => {
            if (result.ok) show('mail', result.data.length ? result.data.length + ' 个账号' : '未绑定')
        }).catch(() => {})
        void window.fdunav?.host.todos?.list().then(result => {
            if (!result.ok) return
            const pending = result.data.filter(todo => !todo.completed)
            const due = pending.filter(todo => todo.dueDate === today).length
            show('todos', due ? '今日到期 ' + due + ' 项' : pending.length ? pending.length + ' 项待办' : '暂无待办')
        }).catch(() => {})
        void Promise.all([window.fdunav?.host.calendar?.list(), window.fdunav?.host.timetable?.cached()]).then(([events, timetable]) => {
            if (!events?.ok || !timetable?.ok) return
            const count = calendarOccurrences(timetable.data, events.data, today, today).length
            show('calendar', count ? '今日 ' + count + ' 项' : '今日空闲')
        }).catch(() => {})
        return () => { active = false }
    }, [open, username])
    return data
}
