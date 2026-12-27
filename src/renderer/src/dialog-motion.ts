export async function dismissPanel(panel: HTMLDialogElement | null, commit: () => void) {
    if (!panel || panel.dataset.closing) return
    panel.dataset.closing = 'true'
    const exit = panel.getAnimations?.().find(animation =>
        'animationName' in animation && animation.animationName === 'calendar-event-exit')
    if (exit) await exit.finished.catch(() => {})
    if (!panel.isConnected) return
    panel.close()
    commit()
    delete panel.dataset.closing
}
