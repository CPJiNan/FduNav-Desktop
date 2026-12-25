import type {Theme} from '../../shared/accounts'

export type {Theme} from '../../shared/accounts'
let currentTheme: Theme = 'auto'

export function readTheme(): Theme {
    return currentTheme
}

export async function initializeTheme() {
    window.fdunav?.host.accounts.onThemeChanged(applyTheme)
    if (window.fdunav?.host.accounts) {
        try {
            const stored = await window.fdunav?.host.accounts.getTheme()
            if (stored.ok) {
                if (stored.data) currentTheme = stored.data
                else await saveTheme(currentTheme)
            }
        } catch {
        }
    }
    applyTheme(currentTheme)
}

export function applyTheme(theme: Theme) {
    currentTheme = theme
    document.documentElement.dataset.theme = theme
}

export async function saveTheme(theme: Theme): Promise<boolean> {
    applyTheme(theme)
    if (!window.fdunav?.host.accounts) return false
    try {
        return (await window.fdunav?.host.accounts.setTheme(theme)).ok
    } catch {
        return false
    }
}

