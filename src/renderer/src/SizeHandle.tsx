import {dismissPanel} from './dialog-motion'
import {useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {maxHeight, minHeight, minWidth, maxWidth, type SizeTarget, type WidgetSize} from '../../shared/dashboard-layout'
import {widgetNames} from './widget-names'
import {Icon} from './Icon'
import './styles/widget-size.css'

export function SizeHandle({id, size, save}: {id: SizeTarget; size?: WidgetSize; save: (size: WidgetSize) => void}) {
    const name = id === 'banner' ? '首页背景' : widgetNames[id]
    const dialog = useRef<HTMLDialogElement>(null)
    const drag = useRef<{start: number; x: number; height: number; width: number; node: HTMLElement;
        limit: number; value?: number; horizontal?: number} | null>(null)
    const [height, setHeight] = useState('')
    const [width, setWidth] = useState(size?.width)
    const [measured, setMeasured] = useState(0)
    const [measuredWidth, setMeasuredWidth] = useState(0)
    const dismiss = () => void dismissPanel(dialog.current, () => {})
    const min = minHeight(id)
    const skipClick = useRef(false)

    function finish(commit: boolean) {
        const current = drag.current
        if (!current) return
        drag.current = null
        current.node.removeAttribute('data-resizing')
        current.node.removeAttribute('data-sizing-width')
        current.node.style.height = size?.height ? size.height + 'px' : ''
        if (id === 'banner') current.node.style.minHeight = current.node.style.height
        current.node.style.flexBasis = typeof size?.width === 'number' ? size.width + 'px' : ''
        if (commit && (current.value !== undefined || current.horizontal !== undefined)) {
            save({width: current.horizontal ?? size?.width, height: current.value ?? size?.height})
        }
    }

    return <>
        <button className="widget-size-handle" type="button" aria-label={'调整' + name + '尺寸'}
                title={id === 'banner' ? '拖动调高，点按设置尺寸' : '拖动调整宽高，点按设置尺寸'} aria-haspopup="dialog"
                onPointerDown={event => {
                    if (!event.isPrimary || event.button !== 0) return
                    const node = event.currentTarget.parentElement!
                    skipClick.current = false
                    drag.current = {node, height: node.offsetHeight, width: node.offsetWidth, start: event.clientY,
                        x: event.clientX, limit: Math.min(maxWidth, node.parentElement!.clientWidth)}
                    event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerMove={event => {
                    const current = drag.current
                    if (!current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
                    const dy = event.clientY - current.start
                    const dx = event.clientX - current.x
                    if (id !== 'banner' && current.limit >= minWidth(id) && (current.horizontal !== undefined || Math.abs(dx) >= 5)) {
                        current.horizontal = Math.round(Math.max(minWidth(id), Math.min(current.limit, current.width + dx)))
                        current.node.dataset.sizingWidth = ''
                        current.node.style.flexBasis = current.horizontal + 'px'
                    }
                    if (current.value !== undefined || Math.abs(dy) >= 5) {
                        current.value = Math.round(Math.max(min, Math.min(maxHeight, current.height + dy)))
                        current.node.style.height = current.value + 'px'
                        if (id === 'banner') current.node.style.minHeight = current.node.style.height
                    }
                    if (current.horizontal === undefined && current.value === undefined) return
                    skipClick.current = true
                    current.node.dataset.resizing = (id === 'banner' ? '' : current.node.offsetWidth + ' × ') +
                        current.node.offsetHeight + ' px'
                }}
                onPointerUp={() => finish(true)} onLostPointerCapture={() => finish(false)}
                onPointerCancel={() => finish(false)}
                onClick={event => {
                    if (event.detail && skipClick.current) return
                    setMeasured(event.currentTarget.parentElement!.offsetHeight)
                    setMeasuredWidth(event.currentTarget.parentElement!.offsetWidth)
                    setHeight(size?.height?.toString() ?? '')
                    setWidth(size?.width)
                    dialog.current?.showModal()
                }}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none"
                 stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M3 13 13 3M9 13 13 9"/>
            </svg>
        </button>
        {createPortal(<dialog className="size-sheet calendar-dialog" ref={dialog} aria-label={name + '尺寸'}
                onCancel={event => {
                    event.preventDefault()
                    dismiss()
                }}
                onClick={event => {
                    if (event.target !== dialog.current) return
                    const box = event.currentTarget.getBoundingClientRect()
                    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)
                        dismiss()
                }}>
            <form onSubmit={event => {
                event.preventDefault()
                save({width, height: height ? Number(height) : undefined})
                dismiss()
            }}>
                <header><strong>{name}尺寸</strong>
                    <button type="button" className="icon-button" aria-label="关闭尺寸设置"
                            onClick={() => dismiss()}><Icon name="close"/></button>
                </header>
                {id !== 'banner' && <div className="size-choices" role="group" aria-label="宽度">
                    {([undefined, 'half', 'full'] as const).map((option, index) =>
                        <button key={index} type="button" aria-pressed={width === option}
                                onClick={() => setWidth(option)}>{['自适应', '半宽', '整行'][index]}</button>)}
                </div>}
                <label>高度（px）
                    <input type="number" inputMode="numeric" min={min} max={maxHeight} step={1}
                           placeholder={'自动 · 当前 ' + measured} value={height} onChange={e => setHeight(e.target.value)}/>
                </label>
                {id !== 'banner' && <label>宽度（px）
                    <input type="number" inputMode="numeric" min={minWidth(id)} max={maxWidth} step={1}
                           placeholder={'当前 ' + measuredWidth} value={typeof width === 'number' ? width : ''}
                           onChange={event => setWidth(event.target.value ? Number(event.target.value) : undefined)}/>
                </label>}
                <footer>
                    <button type="button" className="secondary-button" onClick={() => {
                        setHeight('')
                        setWidth(undefined)
                    }}>恢复自动</button>
                    <button className="primary-button" type="submit">应用</button>
                </footer>
            </form>
        </dialog>, document.body)}
    </>
}
