import {dismissPanel} from './dialog-motion'
import {type ReactNode, useEffect, useRef} from 'react'
import {Icon} from './Icon'

export function ConfirmDialog({
                                  title, message, details, confirmLabel = '确认', busy = false, danger = false,
                                  onConfirm, onCancel
                              }: {
    title: string
    message?: string
    details?: ReactNode
    confirmLabel?: string
    busy?: boolean
    danger?: boolean
    onConfirm: () => void
    onCancel: () => void
}) {
    const dismiss = () => void dismissPanel(dialog.current, onCancel)
    const dialog = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        dialog.current?.showModal()
    }, [])

    return <dialog className={details ? 'calendar-dialog confirm-dialog has-details' : 'calendar-dialog confirm-dialog'}
                   ref={dialog} aria-label={title}
                   onCancel={event => {
                       event.preventDefault()
                       if (!busy) dismiss()
                   }}
                   onClick={event => {
                       if (!busy && event.target === dialog.current) dismiss()
                   }}>
        <div className="calendar-dialog-header">
            <strong>{title}</strong>
            <button type="button" className="icon-button" aria-label="关闭" disabled={busy}
                    onClick={dismiss}><Icon name="close"/></button>
        </div>
        {message && <p className="confirm-dialog-message">{message}</p>}
        {details && <div className="confirm-dialog-details">{details}</div>}
        <div className="calendar-dialog-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={dismiss}>取消</button>
            <button type="button" className={danger ? 'primary-button calendar-delete' : 'primary-button'}
                    disabled={busy} onClick={onConfirm}>{busy ? '处理中…' : confirmLabel}</button>
        </div>
    </dialog>
}
