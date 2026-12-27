const transient = '[data-motion-copy]'
const isolated = '[data-local-motion], [data-private-balance], .dashboard-skeleton, input, textarea, select, option, [contenteditable=true], .campus-switch, .forecast-days, .forecast-scene, .forecast-note, .library-detail, .sky, [data-widget-motion], .is-dragging, .is-leaving, .sr-only'
const layoutItems = 'li, .dashboard-widget, .notice-row, .mail-row, .todo-row, .daily-item, [role=listitem]'
const visibleSelector = layoutItems + ', .rail-unread-dot, .message-unread, .daily-badge, .summary-queue-count, .calendar-loading, .save-status, .chat-status, .dashboard-widget-editor, .widget-remove'
const timing = {duration: 190, easing: 'cubic-bezier(.22,.75,.25,1)'}
const enters = [{opacity: 0, translate: '0 5px'}, {opacity: 1, translate: '0 0'}]
const changes = [{opacity: .25}, {opacity: 1}]

function leave(node: HTMLElement, rect: DOMRect, oldText?: string) {
    if (!node.matches('.rail-unread-dot, .message-unread, .daily-badge, .summary-queue-count, .calendar-loading, .save-status, .chat-status, .todo-row, .dashboard-widget-editor, .widget-remove') ||
        node.querySelector('input, textarea, [contenteditable], [data-private-balance], iframe, video, audio, script')) return
    const copy = node.cloneNode(oldText === undefined) as HTMLElement
    if (oldText !== undefined) copy.textContent = oldText
    copy.dataset.motionCopy = ''
    copy.inert = true
    copy.hidden = false
    copy.classList.remove('is-hidden')
    copy.setAttribute('aria-hidden', 'true')
    for (const child of [copy, ...copy.querySelectorAll('[id], [autofocus], [name], [form]')]) {
        for (const attr of ['id', 'autofocus', 'name', 'form']) child.removeAttribute(attr)
    }
    if (node.isConnected && oldText !== undefined) {
        const source = getComputedStyle(node)
        Object.assign(copy.style, {font: source.font, color: source.color, textAlign: source.textAlign, letterSpacing: source.letterSpacing})
    }
    const style = copy.style
    style.setProperty('position', 'fixed', 'important')
    Object.assign(style, {
        left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px',
        right: 'auto', bottom: 'auto', margin: '0', transform: 'none', overflow: 'hidden'
    })
    if (document.querySelector('dialog:modal')) return
    document.body.append(copy)
    const end = oldText !== undefined ? {opacity: 0} : {opacity: 0, translate: '0 -4px', scale: '.985'}
    const animation = copy.animate([{}, end], {duration: 145, easing: 'ease-out', fill: 'both'})
    const remove = () => copy.remove()
    void animation.finished.then(remove, remove)
}

export function installElementMotion() {
    if (!window.MutationObserver || !window.IntersectionObserver || !document.body.animate) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const visible = new Set<HTMLElement>()
    const boxes = new WeakMap<HTMLElement, DOMRect>()
    const running = new WeakMap<Element, Animation>()
    const effects = new Set<Animation>()
    const blocked = () => reduce.matches || document.hidden || !!document.documentElement.dataset.navigation
    const intersections = new IntersectionObserver(entries => {
        for (const entry of entries) {
            const element = entry.target as HTMLElement
            if (entry.isIntersecting && element.isConnected) {
                visible.add(element)
                boxes.set(element, entry.boundingClientRect)
            } else {
                visible.delete(element)
                if (element.isConnected) boxes.delete(element)
            }
        }
    })

    function track(node: HTMLElement, added: boolean) {
        const update = (element: Element) => {
            if (!(element instanceof HTMLElement) || (added && element.closest(isolated))) return
            if (added) intersections.observe(element)
            else {
                visible.delete(element)
                intersections.unobserve(element)
            }
        }
        if (node.matches(visibleSelector)) update(node)
        for (const child of node.querySelectorAll(visibleSelector)) update(child)
    }

    function play(element: HTMLElement, frames: Keyframe[]) {
        if (running.has(element)) return
        const effect = element.animate(frames, timing)
        running.set(element, effect)
        effects.add(effect)
        const finish = () => {
            effects.delete(effect)
            running.delete(element)
            if (visible.has(element)) remember()
        }
        void effect.finished.then(finish, finish)
    }

    let frame = 0
    function remember() {
        if (frame) return
        frame = requestAnimationFrame(() => {
            frame = 0
            for (const element of visible) {
                if (running.has(element)) continue
                const rect = element.getBoundingClientRect()
                if (rect.width && rect.height) boxes.set(element, rect)
            }
        })
    }

    const observer = new MutationObserver(records => {
        const added = new Set<HTMLElement>()
        const removed = new Set<HTMLElement>()
        const changed = new Map<HTMLElement, string | undefined>()
        let structural = false
        for (const record of records) {
            const target = record.target instanceof HTMLElement ? record.target : record.target.parentElement
            if (!target || target.closest(transient + ', [data-local-motion], .notice-read-panel, [data-private-balance], .dashboard-skeleton, .campus-switch, .forecast-days, .forecast-scene, .forecast-note, .library-detail')) continue
            if (record.attributeName === 'data-widget-motion') {
                if (!target.hasAttribute('data-widget-motion')) remember()
                continue
            }
            if (record.type !== 'childList' && target.closest(isolated)) continue
            if (record.type === 'childList') {
                for (const node of record.removedNodes) {
                    if (node instanceof HTMLElement && !node.matches(transient)) removed.add(node)
                }
                for (const node of record.addedNodes) {
                    if (node instanceof HTMLElement && !node.matches(transient)) added.add(node)
                }
                if (record.addedNodes[0]?.nodeType === Node.TEXT_NODE || record.removedNodes[0]?.nodeType === Node.TEXT_NODE) {
                    if (!target.childElementCount) changed.set(target, record.removedNodes[0]?.textContent ?? undefined)
                }
                if (target !== document.body && !target.closest(isolated)) structural = true
            } else if (record.type === 'characterData') {
                if (!changed.has(target)) changed.set(target, target.childNodes.length === 1 ? record.oldValue ?? undefined : undefined)
            } else if (record.attributeName === 'hidden' || record.attributeName === 'open') {
                const closed = target.hidden || (target instanceof HTMLDialogElement && !target.open)
                if (closed) removed.add(target)
                else added.add(target)
                structural = true
                if (target instanceof HTMLDetailsElement && !target.open) {
                    for (const child of target.children) {
                        if (child instanceof HTMLElement && child.tagName !== 'SUMMARY') removed.add(child)
                    }
                    removed.delete(target)
                }
            } else if (record.attributeName === 'class') {
                const previous = record.oldValue?.split(/\s+/) ?? []
                if (record.oldValue === target.getAttribute('class') || previous.includes('is-dragging')) continue
                if (target.classList.contains('is-hidden') !== previous.includes('is-hidden')) {
                    if (target.classList.contains('is-hidden')) removed.add(target)
                    else added.add(target)
                } else if (!target.matches('.sky, .app-shell, .workspace-shell, .app-rail, .main-content, .dashboard-grid')) {
                    changed.set(target, undefined)
                }
            } else changed.set(target, undefined)
        }
        if (!added.size && !removed.size && !changed.size) return
        for (const node of removed) if (!node.isConnected) track(node, false)
        for (const node of added) if (node.isConnected && !removed.has(node)) track(node, true)
        if (blocked() || document.querySelector('.is-dragging')) {
            remember()
            return
        }

        const motions = new Map<HTMLElement, Keyframe[]>()
        const exits = new Map<HTMLElement, {rect: DOMRect; text?: string}>()
        const nested = (node: HTMLElement, group: Set<HTMLElement>) => {
            for (let p = node.parentElement; p; p = p.parentElement) if (group.has(p) || running.has(p)) return true
            return false
        }
        for (const node of removed) {
            const rect = boxes.get(node)
            if (!rect || !rect.width || !rect.height || node.closest(isolated) || nested(node, removed)) continue
            if (!node.isConnected || node.hidden || node.classList.contains('is-hidden') ||
                node.parentElement?.matches('details:not([open])') ||
                (node instanceof HTMLDialogElement && !node.open)) exits.set(node, {rect})
        }
        for (const node of added) {
            if (!node.isConnected || removed.has(node) || nested(node, added) || node.closest(isolated) ||
                node.matches('dialog, .summary-queue-panel, .app-shell, .app-rail')) continue
            if (node instanceof HTMLDetailsElement && node.open) {
                added.delete(node)
                for (const child of node.children) if (child instanceof HTMLElement && child.tagName !== 'SUMMARY') motions.set(child, enters)
            } else motions.set(node, enters)
        }
        for (const [node, text] of changed) {
            if (!node.isConnected || node.closest(isolated + ', [data-streaming=true]') || added.has(node) || nested(node, added) || running.has(node)) continue
            const rect = boxes.get(node)
            if (text && rect && text !== node.textContent && !node.childElementCount) exits.set(node, {rect, text})
            if (node.matches('button, [role=tab], [role=option], .settings-page, .mailbox-workspace, .chat-workspace')) {
                motions.set(node, [{scale: '.97'}, {scale: '1'}])
            } else if (!node.childElementCount || node.matches('small, time, strong, .icon, [role=status], [role=alert]')) {
                motions.set(node, changes)
            }
        }
        const loadingFinished = [...removed].some(node => node.matches('.dashboard-skeleton'))
        if (structural && !scrolling && !loadingFinished) {
            for (const node of visible) {
                if (!node.matches(layoutItems) || motions.has(node) || running.has(node) || node.closest(isolated)) continue
                const before = boxes.get(node)
                if (!before) continue
                const after = node.getBoundingClientRect()
                const x = before.left - after.left, y = before.top - after.top
                boxes.set(node, after)
                if (Math.abs(x) + Math.abs(y) > 1 && Math.abs(y) < innerHeight) {
                    motions.set(node, [{translate: x + 'px ' + y + 'px'}, {translate: '0 0'}])
                }
            }
        }
        if (!scrolling) {
            for (const [node, {rect, text}] of exits) leave(node, rect, text)
        }
        for (const [node, frames] of motions) {
            if (node.isConnected && !node.hidden && !nested(node, added)) play(node, frames)
        }
        if (structural) remember()
    })

    let scrolling = false
    let scrollTimer = 0
    function onScroll() {
        if (reduce.matches) return
        scrolling = true
        window.clearTimeout(scrollTimer)
        scrollTimer = window.setTimeout(() => {
            scrolling = false
            remember()
        }, 100)
    }

    function start() {
        if (reduce.matches) return
        for (const node of document.body.children) if (node instanceof HTMLElement && !node.matches(transient)) track(node, true)
        observer.observe(document.body, {
            subtree: true, childList: true, characterData: true, characterDataOldValue: true,
            attributeOldValue: true,
            attributeFilter: ['data-widget-motion', 'open', 'hidden', 'class', 'aria-current', 'aria-selected', 'aria-expanded', 'aria-pressed', 'aria-checked', 'disabled']
        })
    }
    function stop() {
        observer.disconnect()
        intersections.disconnect()
        visible.clear()
        for (const effect of effects) effect.cancel()
        for (const copy of document.querySelectorAll(transient)) copy.remove()
        window.clearTimeout(scrollTimer)
        scrolling = false
        cancelAnimationFrame(frame)
        frame = 0
    }
    const onPreference = () => reduce.matches ? stop() : start()
    reduce.addEventListener('change', onPreference)
    window.addEventListener('resize', remember)
    document.addEventListener('scroll', onScroll, {capture: true, passive: true})
    start()
    return () => {
        reduce.removeEventListener('change', onPreference)
        stop()
        window.removeEventListener('resize', remember)
        document.removeEventListener('scroll', onScroll, true)
    }
}
