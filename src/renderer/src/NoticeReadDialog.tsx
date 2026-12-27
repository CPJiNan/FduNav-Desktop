import {dismissPanel} from './dialog-motion'
import {useLayoutEffect, useRef} from 'react'
import './styles/calendar.css'

export function NoticeReadDialog({count, busy, error, onConfirm, onClose}: {
    count: number; busy: boolean; error: string; onConfirm: () => Promise<boolean>; onClose: () => void
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    const closing = useRef(false)
    useLayoutEffect(() => {
        const element = dialog.current
        if (!element) return
        element.showModal()
        return () => element.close()
    }, [])

    async function dismiss() {
        const panel = dialog.current
        if (!panel?.open || busy || closing.current) return
        closing.current = true
        await dismissPanel(panel, onClose)
    }

    return <dialog ref={dialog} className="calendar-dialog notice-read-panel" aria-labelledby="notice-read-title"
                   aria-describedby="notice-read-description" aria-busy={busy}
                   onCancel={event => {
                       event.preventDefault()
                       void dismiss()
                   }} onKeyDown={event => {
                       if (event.key === 'Escape') event.stopPropagation()
                   }} onClick={event => {
                       if (event.target !== dialog.current) return
                       const bounds = event.currentTarget.getBoundingClientRect()
                       if (event.clientX < bounds.left || event.clientX > bounds.right ||
                           event.clientY < bounds.top || event.clientY > bounds.bottom) void dismiss()
                   }}>
        <div className="calendar-dialog-header"><strong id="notice-read-title">一键已读</strong></div>
        <p id="notice-read-description">确认将当前 {count} 条未读通知标记为已读？</p>
        {error && <p className="account-error" role="alert">{error}</p>}
        <div className="calendar-dialog-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void dismiss()}>取消</button>
            <button type="button" className="primary-button" disabled={busy} onClick={async () => {
                if (!closing.current && !busy && await onConfirm()) await dismiss()
            }}>{busy ? '正在标记…' : '确认已读'}</button>
        </div>
    </dialog>
}
