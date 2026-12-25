import type {AccountAPI, Result} from './accounts'
import type {AppInfoAPI} from './app-info'
import type {CalendarAPI, CalendarView} from './calendar'
import type {CampusCardAPI} from './campus-card'
import type {ChatAPI} from './chat'
import type {DailyAPI} from './daily-report'
import type {GeneralSettingsAPI} from './general-settings'
import type {LibraryAPI} from './library'
import type {LlmAPI} from './llm'
import type {MailAPI, MailItem} from './mail'
import type {MemoryAPI} from './memory'
import type {MessagePreferencesAPI} from './message-preferences'
import type {Notice, NoticesAPI} from './notices'
import type {NotificationSettingsAPI} from './notification-settings'
import type {PluginTasksAPI} from './plugin-tasks'
import type {ResearchAPI} from './research'
import type {SourcesAPI} from './sources'
import type {TimetableAPI} from './timetable'
import type {TodosAPI} from './todos'
import type {WeatherAPI} from './weather'
import type {PluginWidget, WidgetNavigateEvent, WidgetState} from './plugin-widgets'

export const pluginApiVersion = 2
export const pluginScheme = 'fdunav-plugin'

export interface PluginServices {
    accounts: AccountAPI
    app: AppInfoAPI & import('./app-info').AppUpdatesAPI
    calendar: CalendarAPI
    campusCard: CampusCardAPI
    chat: ChatAPI
    dailyReport: DailyAPI
    generalSettings: GeneralSettingsAPI
    library: LibraryAPI
    llm: LlmAPI & import('./llm').LlmProfilesAPI
    mail: MailAPI
    memory: MemoryAPI
    messagePreferences: MessagePreferencesAPI
    notices: NoticesAPI
    notificationSettings: NotificationSettingsAPI
    plugins: PluginManagerAPI & PluginUpdatesAPI
    research: ResearchAPI
    tasks: PluginTasksAPI
    sources: SourcesAPI
    timetable: TimetableAPI
    todos: TodosAPI
    weather: WeatherAPI
}

export const pluginBuiltinPages = ['dashboard', 'daily', 'notices', 'chat', 'mail', 'calendar', 'todos'] as const
export const pluginBuiltinSettings = [
    'general', 'daily', 'notifications', 'account', 'messages', 'sources', 'llm', 'research', 'mail', 'about'
] as const
export type BuiltinPage = typeof pluginBuiltinPages[number]
export type BuiltinSetting = typeof pluginBuiltinSettings[number]
export const builtinSettingLabels: Record<BuiltinSetting, string> = {
    general: '通用', daily: '日报', notifications: '通知', account: '账号', messages: '消息偏好',
    sources: '消息来源', llm: 'LLM', research: '旦挞', mail: '邮箱', about: '关于'
}
export type PluginSettingRoute = `settings.${BuiltinSetting}`

export function isPluginSettingRoute(value: unknown): value is PluginSettingRoute {
    return typeof value === 'string' && pluginBuiltinSettings.some(id => value === `settings.${id}`)
}

export type PluginView = 'app' | 'titlebar' | `page.${BuiltinPage}` | PluginSettingRoute
export const pluginViews: readonly PluginView[] = [
    'app', 'titlebar', ...pluginBuiltinPages.map(id => `page.${id}` as const),
    ...pluginBuiltinSettings.map(id => `settings.${id}` as const)
]
export type PluginRoute = `page.${BuiltinPage}` | `settings.${BuiltinSetting | 'plugins'}` | `plugin.${string}`
export type PluginSurface = PluginView | `plugin.${string}` | `widget.${string}`

export const iconNames = [
    'search', 'mail', 'refresh', 'reset', 'map-pin', 'external', 'chevron', 'user', 'notices', 'calendar',
    'plus', 'settings', 'processor', 'tag', 'panel', 'folder', 'sun', 'moon', 'monitor', 'check', 'arrow',
    'book', 'docs', 'news', 'info', 'compass', 'close', 'minimize', 'maximize', 'restore', 'filter', 'clean', 'sparkles',
    'todo', 'grip', 'dashboard', 'chat', 'chat-plus', 'send', 'stop', 'pencil', 'square-pen', 'card', 'pin',
    'copy', 'trash', 'star', 'reply', 'attachment', 'inbox', 'forward', 'eye', 'eye-off', 'cup', 'more',
    'menu', 'github', 'puzzle'
] as const
export type IconName = typeof iconNames[number]

export function isIconName(value: unknown): value is IconName {
    return typeof value === 'string' && (iconNames as readonly string[]).includes(value)
}

export interface PluginPage {
    id: string
    title: string
    entry: string
    icon?: IconName
}

export interface PluginPageLink {
    route: `plugin.${string}`
    pluginId: string
    pluginName: string
    title: string
    icon: IconName
}

export interface PluginSettingLink {
    route: PluginSettingRoute
    pluginId: string
    pluginName: string
}

export type PluginManifest = PluginManifestV2 | import('../plugin-sdk/legacy-api').LegacyManifest

export interface PluginManifestV2 {
    main?: string
    dependencies?: Record<string, string>
    apiVersion: typeof pluginApiVersion
    id: string
    name: string
    version: string
    description?: string
    views?: Partial<Record<PluginView, string>>
    pages?: PluginPage[]
    widgets?: PluginWidget[]
}

export interface PluginReadme {
    name: string
    markdown: string
    repo?: string
}

export interface InstalledPlugin {
    error?: string
    hasReadme: boolean
    readmeMarket?: MarketEntry
    manifest: PluginManifest
    enabled: boolean
}

export type PluginManagerTab = 'local' | 'market'

export interface OpenPluginManagerOptions {
    tab?: PluginManagerTab
    reload?: boolean
    host?: boolean
}

export interface OpenPluginManagerEvent {
    tab: PluginManagerTab
    host: boolean
}

export interface PluginLoadFailure {
    key: string
    id?: string
    name: string
    version?: string
    reason: string
}

export interface PluginState {
    failures?: PluginLoadFailure[]
    installed: InstalledPlugin[]
    application: string | null
    safeMode: boolean
    issues: string[]
    installedReadmes?: string[]
    download?: PluginDownloadProgress
    openManager?: OpenPluginManagerEvent
    navigateMain?: WidgetNavigateEvent
}

export interface MarketEntry {
    id: string
    name: string
    description: string
    repo: string
    author: string
}

export interface PluginUpdateInfo {
    id: string
    currentVersion: string
    status: 'available' | 'latest' | 'ahead' | 'unknown' | 'unmanaged' | 'unavailable' | 'error'
    latestVersion?: string
    releaseUrl?: string
    changelog?: string
    publishedAt?: string
    error?: string
}

export interface MarketState {
    configured: boolean
    updatedAt: string | null
    entries: MarketEntry[]
    warnings: string[]
}

export interface PluginDownloadProgress {
    status?: 'preparing' | 'downloading' | 'installing' | 'completed' | 'cancelled' | 'failed'
    revision?: number
    pluginId?: string
    expiresAt?: number
    source: 'market' | 'url'
    received: number
    total: number | null
    attempt: number
    attempts: number
}

export const githubProxies: readonly string[] = [
    'https://github.com',
    'https://gh-proxy.org',
    'https://v4.gh-proxy.org',
    'https://v6.gh-proxy.org',
    'https://cdn.gh-proxy.org'
]

export function normalizeGithubProxy(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 2048) return null
    const text = value.trim()
    if (!/^https:\/\/[^/]/i.test(text) || /[\s\\?#]/.test(text)) return null
    try {
        const url = new URL(text)
        if (url.username || url.password || url.pathname.includes('://')) return null
        return url.href.replace(/\/+$/, '')
    } catch {
        return null
    }
}

export interface PluginUpdatesAPI {
    getGithubProxy(): Promise<Result<string>>

    testGithubProxy(proxy: string): Promise<Result<number>>

    setGithubProxy(proxy: string): Promise<Result<void>>

    checkUpdates(force?: boolean): Promise<Result<PluginUpdateInfo[]>>

    updatePlugin(id: string, version: string): Promise<Result<PluginState>>
}

export interface PluginManagerAPI {
    get(): Promise<Result<PluginState>>

    openWidget(pluginId: string, id: string): Promise<Result<WidgetState>>

    hasReadme(id: string): Promise<Result<boolean>>

    readme(id: string): Promise<Result<PluginReadme | null>>

    openLink(url: string): Promise<Result<void>>

    market(force?: boolean): Promise<Result<MarketState>>

    stars(repo: string): Promise<Result<number | null>>

    installFromMarket(id: string): Promise<Result<PluginState>>

    cancelInstall(): Promise<Result<null>>

    onDownloadProgress(callback: (progress: PluginDownloadProgress) => void): () => void

    reload(): Promise<Result<PluginState>>

    installFromDirectory(): Promise<Result<PluginState | null>>

    installFromArchive(): Promise<Result<PluginState | null>>

    installFromUrl(url: string): Promise<Result<PluginState>>

    setEnabled(id: string, enabled: boolean): Promise<Result<PluginState>>

    selectApplication(id: string | null): Promise<Result<PluginState>>

    remove(id: string): Promise<Result<PluginState>>

    openManager(options?: OpenPluginManagerOptions): Promise<Result<void>>

    onOpenManager(callback: (options: OpenPluginManagerEvent) => void): () => void

    onNavigateMain(callback: (event: WidgetNavigateEvent) => void): () => void

    enterSafeMode(): Promise<Result<void>>

    exitSafeMode(): Promise<Result<void>>
}

export interface WindowControlsAPI {
    minimize(): void

    toggleMaximize(): void

    close(): void

    isMaximized(): Promise<boolean>

    onMaximizedChanged(callback: (maximized: boolean) => void): () => void
}

export interface PluginViewState {
    widget?: WidgetState
    setup?: 'login' | 'preferences'
    calendarView?: CalendarView
    notice?: Notice | null
    mail?: MailItem | null
    pages?: PluginPageLink[]
    settings?: PluginSettingLink[]
    openPlugins?: boolean
    managerSequence?: number
    pluginTab?: PluginManagerTab
}

export interface PluginDragRegion {
    x: number
    y: number
    width: number
    height: number
}

export function pluginWebLink(value: string, base?: string): string | null {
    if (!value || value.length > 2048) return null
    try {
        const url = new URL(value, base)
        return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password ? url.href : null
    } catch {
        return null
    }
}

export function pluginOrigin(id: string) {
    return `${pluginScheme}://${id}`
}
