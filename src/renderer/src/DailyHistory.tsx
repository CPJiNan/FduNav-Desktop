import {useEffect, useId, useRef, useState} from 'react'
import {Icon} from './Icon'

type Props = {dates: string[]; value: string; onChange: (date: string) => void}

export function DailyHistory({dates, value, onChange}: Props) {
    const id = useId()
    const root = useRef<HTMLDivElement>(null)
    const trigger = useRef<HTMLButtonElement>(null)
    const menu = useRef<HTMLDivElement>(null)
    const [open, setOpen] = useState(false)
    const options = ['', ...new Set([value, ...dates].filter(Boolean))]

    useEffect(() => {
        if (!open) return
        menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus()
        function outside(event: PointerEvent) {
            if (!root.current?.contains(event.target as Node)) setOpen(false)
        }
        document.addEventListener('pointerdown', outside)
        return () => document.removeEventListener('pointerdown', outside)
    }, [open])

    function close() {
        setOpen(false)
        trigger.current?.focus()
    }

    return <div className="daily-history" ref={root} data-local-motion=""
                onBlur={event => {
                    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
                }}
                onKeyDown={event => {
                    if (event.key === 'Escape' && open) {
                        event.preventDefault()
                        event.stopPropagation()
                        close()
                        return
                    }
                    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault()
                    if (!open) {
                        setOpen(true)
                        return
                    }
                    const buttons = Array.from(menu.current?.querySelectorAll('button') ?? [])
                    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
                        (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length
                    buttons[next]?.focus()
                }}>
        <button className="daily-history-select" type="button" ref={trigger}
                aria-haspopup="menu" aria-expanded={open} aria-controls={id}
                aria-label={'选择历史日报，' + (value || '当前日报')} onClick={() => setOpen(!open)}>
            <Icon name="calendar"/><span>{value || '当前日报'}</span><Icon name="chevron"/>
        </button>
        <div id={id} className="daily-history-options" role="menu" aria-label="选择日报日期"
             ref={menu} onMouseDown={event => event.preventDefault()} inert={!open} aria-hidden={!open}>
            {options.map(date => <button key={date} type="button" role="menuitemradio"
                    tabIndex={-1} aria-checked={value === date} onClick={() => {
                        close()
                        if (date !== value) onChange(date)
                    }}>
                <span>{date || '当前日报'}</span>
                {date && <small>{new Date(date + 'T12:00:00').toLocaleDateString('zh-CN', {weekday: 'short'})}</small>}
                {value === date && <Icon name="check"/>}
            </button>)}
        </div>
    </div>
}
