const handles = '.sidebar-drag-handle,.source-drag-handle'

document.addEventListener('pointerdown', start => {
    if (start.pointerType === 'mouse' || !start.isPrimary || !(start.target instanceof Element)) return
    const handle = start.target.closest<HTMLButtonElement>(handles)
    if (!handle?.draggable || handle.disabled || handle.getAttribute('aria-disabled') === 'true') return
    start.preventDefault()
    handle.setPointerCapture(start.pointerId)
    const area = handle.closest('ul')
    const controller = new AbortController()
    const transfer = new DataTransfer()
    const options = {signal: controller.signal}
    let target: Element | null = null

    function dispatch(element: Element, type: string, event: PointerEvent) {
        const drag = new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: event.clientX,
            clientY: event.clientY
        })
        Object.defineProperty(drag, 'dataTransfer', {value: transfer})
        return element.dispatchEvent(drag)
    }

    if (!dispatch(handle, 'dragstart', start)) return
    handle.addEventListener('pointermove', event => {
        const next = document.elementFromPoint(event.clientX, event.clientY)?.closest('li')
        if (target && target !== next) dispatch(target, 'dragleave', event)
        target = next && area?.contains(next) ? next : null
        if (!target) return
        dispatch(target, 'dragover', event)
        const rect = target.getBoundingClientRect()
        if (event.clientY < rect.top + 12 || event.clientY > rect.bottom - 12) {
            target.scrollIntoView({block: 'nearest'})
        }
    }, options)

    function finish(event: PointerEvent) {
        controller.abort()
        if (event.type === 'pointerup' && target) dispatch(target, 'drop', event)
        dispatch(handle!, 'dragend', event)
    }

    handle.addEventListener('pointerup', finish, options)
    handle.addEventListener('pointercancel', finish, options)
    handle.addEventListener('lostpointercapture', finish, options)
})
