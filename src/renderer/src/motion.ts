import {flushSync} from 'react-dom'

type Direction = 'tab' | 'forward' | 'back'
type NavigationDocument = Document & {
    startViewTransition?: (update: () => void) => {finished: Promise<void>}
}

let current: Promise<void> | undefined

export function navigate(change: () => void, direction: Direction = 'tab') {
    const doc = document as NavigationDocument
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        doc.visibilityState === 'hidden' || doc.querySelector('.balance-toggle[aria-pressed=true]')) {
        change()
        return
    }
    if (!doc.startViewTransition) {
        doc.documentElement.dataset.navigation = direction
        try {
            flushSync(change)
        } finally {
            queueMicrotask(() => { delete doc.documentElement.dataset.navigation })
        }
        const workspace = doc.querySelector<HTMLElement>('.workspace-shell')
        workspace?.getAnimations?.().filter(animation => animation.id === 'page-entry').forEach(animation => animation.cancel())
        workspace?.animate?.([{opacity: .6, transform: 'translateY(5px)'}, {opacity: 1, transform: 'none'}],
            {id: 'page-entry', duration: 200, easing: 'ease-out'})
        return
    }
    const root = doc.documentElement
    root.dataset.navigation = direction
    const transition = doc.startViewTransition(() => flushSync(change))
    current = transition.finished
    const finish = () => {
        if (current !== transition.finished) return
        current = undefined
        delete root.dataset.navigation
    }
    void transition.finished.then(finish, finish)
}
