import {dismissPanel} from './dialog-motion'
import {useLayoutEffect, useRef, useState} from 'react'
import type {TodoInput} from '../../shared/todos'
import {type CalendarReminderMinutes, calendarReminderOptions} from '../../shared/calendar-reminders'
import {Icon} from './Icon'
import './styles/calendar.css'

export function TodoDialog({draft, busy, error, onChange, onSave, onClose, onRemove}: {
    draft: TodoInput; busy: boolean; error: string;
    onChange: (draft: TodoInput) => void; onSave: () => Promise<boolean>; onClose: () => void; onRemove?: () => Promise<boolean>
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    const title = useRef<HTMLInputElement>(null)
    const [confirmRemove, setConfirmRemove] = useState(false)
    const closing = useRef(false)
    useLayoutEffect(() => {
        const panel = dialog.current
        if (!panel) return
        panel.showModal()
        if (!window.matchMedia('(pointer: coarse)').matches) title.current?.focus()
        return () => panel.close()
    }, [])

    async function dismiss() {
        const panel = dialog.current
        if (!panel?.open || busy || closing.current) return
        closing.current = true
        await dismissPanel(panel, onClose)
    }

    return <dialog className="calendar-dialog todo-panel" ref={dialog} aria-label={draft.id ? '编辑待办' : '新建待办'}
                   aria-busy={busy} data-local-motion=""
                   onCancel={event => {
                       event.preventDefault()
                       void dismiss()
                   }}
                   onKeyDown={event => {
                       if (event.key === 'Escape') event.stopPropagation()
                   }}
                   onClick={event => {
                       if (busy || event.target !== dialog.current) return
                       const bounds = event.currentTarget.getBoundingClientRect()
                       if (event.clientX < bounds.left || event.clientX > bounds.right ||
                           event.clientY < bounds.top || event.clientY > bounds.bottom) void dismiss()
                   }}>
        <div className="calendar-dialog-header">
            <strong>{draft.id ? '编辑待办' : '新建待办'}</strong>
            <button type="button" className="icon-button" aria-label="关闭待办" disabled={busy}
                    onClick={() => void dismiss()}><Icon name="close"/></button>
        </div>
        <form className="calendar-event-form" onSubmit={async event => {
            event.preventDefault()
            if (!busy && !closing.current && await onSave()) await dismiss()
        }}>
            <label>名称<input ref={title} value={draft.title} required maxLength={200} disabled={busy}
                              onChange={event => {
                                  onChange({...draft, title: event.target.value});
                              }}/></label>
            <label>截止日期<input type="date" min="1900-01-01" max="2100-12-31" value={draft.dueDate}
                                  disabled={busy}
                                  onChange={event => {
                                      onChange({...draft, dueDate: event.target.value});
                                  }}/></label>
            <label>截止时间<input type="time" step={60} value={draft.dueTime} required={!!draft.dueDate}
                                  disabled={busy || !draft.dueDate}
                                  onChange={event => {
                                      onChange({...draft, dueTime: event.target.value});
                                  }}/></label>
            <label>提醒时间<select value={draft.reminderMinutes} disabled={busy || !draft.dueDate}
                                   onChange={event => {
                                       onChange({
                                           ...draft,
                                           reminderMinutes: Number(event.target.value) as CalendarReminderMinutes
                                       });
                                   }}>
                {calendarReminderOptions.map(option =>
                    <option key={option.value} value={option.value}>{option.label}</option>)}
            </select></label>
            <label>备注<textarea rows={3} maxLength={5000} value={draft.notes} disabled={busy}
                                 onChange={event => {
                                     onChange({...draft, notes: event.target.value});
                                 }}/></label>
            {error && <p className="account-error" role="alert">{error}</p>}
            <div className="calendar-dialog-actions">
                {draft.id && onRemove &&
                    <button type="button" className="secondary-button calendar-delete" disabled={busy}
                            onClick={async () => {
                                if (!confirmRemove) setConfirmRemove(true)
                                else if (!closing.current && await onRemove()) await dismiss()
                            }}>
                        {confirmRemove ? '确认删除' : '删除'}</button>}
                <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>取消</button>
                <button type="submit" className="primary-button" disabled={busy}>{busy ? '正在保存…' : '保存'}</button>
            </div>
        </form>
    </dialog>
}
