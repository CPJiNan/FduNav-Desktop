import type {Result} from './accounts'

export type CloseAction = 'tray' | 'quit'

export function isCloseAction(value: unknown): value is CloseAction {
    return value === 'tray' || value === 'quit'
}

export const sidebarItemIds = ['dashboard', 'daily', 'notices', 'chat', 'mail', 'calendar', 'todos'] as const
export type SidebarItemId = typeof sidebarItemIds[number]

export type PluginPageSidebarId = `plugin.${string}`

export type SidebarItemKey = SidebarItemId | PluginPageSidebarId

const pluginPagePrefix = 'plugin.'

export interface SidebarItem {
    id: SidebarItemKey
    enabled: boolean
}

export const defaultSidebarItems: readonly SidebarItem[] = sidebarItemIds.map(id => ({id, enabled: true}))

export function isSidebarItemId(value: unknown): value is SidebarItemId {
    return typeof value === 'string' && (sidebarItemIds as readonly string[]).includes(value)
}

export function isPluginPageSidebarId(value: unknown): value is PluginPageSidebarId {
    return typeof value === 'string' && value.startsWith(pluginPagePrefix) && value.length > pluginPagePrefix.length
}

function availablePages(pluginPageIds: readonly string[]) {
    return [...new Set(pluginPageIds)].filter(isPluginPageSidebarId)
}

/** 按 id 去重并补齐缺失项，保证顺序、数量与类型始终有效。 */
export function normalizeSidebarItems(value: unknown, pluginPageIds: readonly string[] = []): SidebarItem[] {
    const pages = availablePages(pluginPageIds)
    const known = new Set<string>([...sidebarItemIds, ...pages])
    const items: SidebarItem[] = []
    if (Array.isArray(value)) {
        for (const entry of value) {
            if (!entry || typeof entry !== 'object') continue
            const {id, enabled} = entry as { id?: unknown; enabled?: unknown }
            if (!isSidebarItemId(id) && !(isPluginPageSidebarId(id) && known.has(id))) continue
            if (typeof enabled !== 'boolean' || items.some(item => item.id === id)) continue
            items.push({id, enabled})
        }
    }
    for (const item of defaultSidebarItems) {
        if (!items.some(entry => entry.id === item.id)) items.push({...item})
    }
    for (const id of pages) {
        if (!items.some(entry => entry.id === id)) items.push({id, enabled: true})
    }
    return items
}

export function parseSidebarItems(value: unknown, pluginPageIds: readonly string[] = []): SidebarItem[] | null {
    const pages = availablePages(pluginPageIds)
    const known = new Set<string>([...sidebarItemIds, ...pages])
    if (!Array.isArray(value) || value.length !== known.size) return null
    const items: SidebarItem[] = []
    for (const entry of value) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
        const {id, enabled} = entry as { id?: unknown; enabled?: unknown }
        if (typeof id !== 'string' || typeof enabled !== 'boolean' || !known.has(id)) return null
        const key = id as SidebarItemKey
        if (items.some(item => item.id === key)) return null
        items.push({id: key, enabled})
    }
    return items
}

export interface GeneralSettings {
    launchAtLogin: boolean
    launchAtLoginAvailable: boolean
    closeAction: CloseAction
    sidebar: SidebarItem[]
}

export interface GeneralSettingsAPI {
    get(): Promise<Result<GeneralSettings>>

    setLaunchAtLogin(enabled: boolean): Promise<Result<GeneralSettings>>

    setCloseAction(action: CloseAction): Promise<Result<GeneralSettings>>

    setSidebar(items: SidebarItem[]): Promise<Result<GeneralSettings>>

    onSidebarChanged(callback: (items: SidebarItem[]) => void): () => void
}
