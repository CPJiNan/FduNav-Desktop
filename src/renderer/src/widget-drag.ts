import type {PointerEvent as ReactPointerEvent} from 'react'

const moving = new WeakMap<HTMLElement, Animation>()
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high))

function settle(item: HTMLElement, before: DOMRect, lifted: boolean) {
    const after = item.getBoundingClientRect()
    const x = before.left - after.left
    const y = before.top - after.top
    if (Math.abs(x) + Math.abs(y) < 0.5 || !item.animate) return
    item.dataset.widgetMotion = lifted ? 'lifted' : 'moving'
    const animation = item.animate([
        {translate: `${x}px ${y}px`},
        {translate: '0px 0px'}
    ], {
        duration: clamp(245 + Math.hypot(x, y) * .45, 260, 430),
        easing: 'cubic-bezier(.2,.82,.24,1)'
    })
    moving.set(item, animation)
    const cleanup = () => {
        if (moving.get(item) !== animation) return
        moving.delete(item)
        delete item.dataset.widgetMotion
    }
    void animation.finished.then(cleanup, cleanup)
}

export function dragWidget(start: ReactPointerEvent<HTMLButtonElement>, drop: (index: number) => void) {
    if (!start.isPrimary || start.button !== 0) return
    const handle: HTMLButtonElement = start.currentTarget
    const source = handle.closest<HTMLElement>('[data-widget-item]')
    const parent = source?.parentElement
    const viewportElement = source?.closest<HTMLElement>('.main-content, .widget-sheet')
    if (!source || !parent || !viewportElement || parent.querySelector('.is-dragging')) return
    const item = source, list = parent, scroller = viewportElement
    const items = [...list.querySelectorAll<HTMLElement>(':scope > [data-widget-item]')]
    const from = items.indexOf(item)
    if (from < 0) return
    const startScroll = scroller.scrollTop
    const sheet = scroller.matches('.widget-sheet')
    const controller = new AbortController()
    const options = {signal: controller.signal}
    let x = start.clientX, y = start.clientY, frame = 0, target = from, active = false
    let origin = item.getBoundingClientRect()
    const grabX = x - origin.left, grabY = y - origin.top
    let previousTime = 0

    function update(time = 0) {
        frame = 0
        if (!item.isConnected) return finish()
        const viewport = scroller.getBoundingClientRect()
        const top = sheet ? scroller.querySelector('header')!.getBoundingClientRect().bottom : viewport.top
        const bottom = sheet ? viewport.bottom : document.querySelector('.dashboard-edit-dock')?.getBoundingClientRect().top ?? viewport.bottom
        const edge = y < top + 56 ? y - top - 56 : Math.max(0, y - bottom + 56)
        const previous = scroller.scrollTop
        if (edge && time) {
            const dt = clamp(time - previousTime, 0, 32)
            const speed = Math.min(1, Math.abs(edge) / 56)
            scroller.scrollTop += Math.sign(edge) * Math.max(1, dt * .65 * speed * speed)
        }
        previousTime = time
        if (previous !== scroller.scrollTop) frame = requestAnimationFrame(update)

        const bounds = list.getBoundingClientRect()
        const scroll = scroller.scrollTop - startScroll
        const dx = clamp(x - grabX - origin.left, bounds.left - origin.left, bounds.right - origin.right)
        const offset = clamp(y - grabY, top + 6, bottom - 24) - origin.top + scroll
        const dy = Math.min(offset, bounds.bottom - origin.bottom + scroll)
        item.style.translate = dx + 'px ' + dy + 'px'

        const centerX = (origin.left + origin.right) / 2 + dx
        const centerY = (origin.top + origin.bottom) / 2 + dy - scroll
        const threshold = clamp((origin.bottom - origin.top) * .3, 16, 48)
        const probe = dy >= 0 ? origin.bottom + dy - scroll - threshold : origin.top + dy - scroll + threshold
        let next = from
        let horizontal = false
        let distance = Infinity
        for (const [index, candidate] of items.entries()) {
            if (index === from) continue
            const rect = candidate.getBoundingClientRect()
            const sameRow = Math.abs(rect.top - origin.top + scroll) < 2
            const tolerance = index === target ? 8 : 0
            if (sameRow) {
                if (Math.abs(dy) > (origin.bottom - origin.top) / 2 ||
                    centerX < rect.left - tolerance || centerX > rect.right + tolerance) continue
            } else {
                if ((index > from) !== (dy > 0)) continue
                if (probe < rect.top - 7 - tolerance || probe > rect.bottom + 7 + tolerance) continue
            }
            const score = Math.abs(centerX - (rect.left + rect.right) / 2) +
                Math.abs(centerY - (rect.top + rect.bottom) / 2) - tolerance
            if (score < distance) {
                distance = score
                next = index
                horizontal = sameRow
            }
        }
        if (target !== next) {
            items[target].removeAttribute('data-insert')
            target = next
            if (target !== from) {
                const earlier = target < from
                items[target].dataset.insert = horizontal ? (earlier ? 'left' : 'right') : (earlier ? 'before' : 'after')
            }
        }
    }

    function finish(event?: PointerEvent) {
        if (event && event.pointerId !== start.pointerId) return
        cancelAnimationFrame(frame)
        if (event?.type === 'pointerup' && active && item.isConnected) {
            x = event.clientX
            y = event.clientY
            update()
        }
        controller.abort()
        if (handle.hasPointerCapture(start.pointerId)) handle.releasePointerCapture(start.pointerId)
        if (!active) return
        const animate = item.isConnected && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const positions = animate ? items.map(node => node.getBoundingClientRect()) : []
        item.style.removeProperty('translate')
        item.classList.remove('is-dragging')
        items[target].removeAttribute('data-insert')
        if (event?.type === 'pointerup' && target !== from) drop(target)
        positions.forEach((rect, index) => settle(items[index], rect, index === from))
    }

    handle.setPointerCapture(start.pointerId)
    handle.addEventListener('pointermove', event => {
        if (event.pointerId !== start.pointerId) return
        x = event.clientX
        y = event.clientY
        if (!active) {
            if (Math.hypot(x - start.clientX, y - start.clientY) < 5) return
            active = true
            for (const node of items) moving.get(node)?.cancel()
            origin = item.getBoundingClientRect()
            item.classList.add('is-dragging')
        }
        if (!frame) frame = requestAnimationFrame(update)
    }, options)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        handle.addEventListener(type, finish, options)
    }
    window.addEventListener('blur', () => finish(), options)
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape') finish()
    }, options)
}
