import type {AccountAPI, Result} from './accounts'
import type {AppInfoAPI} from './app-info'
import type {CalendarAPI, CalendarView} from './calendar'
import type {CampusCardAPI} from './campus-card'
import type {ChatAPI} from './chat'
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

export const pluginApiVersion = 1
export const pluginScheme = 'fdunav-plugin'

export interface PluginServices {
    accounts: AccountAPI
    appInfo: AppInfoAPI
    calendar: CalendarAPI
    campusCard: CampusCardAPI
    chat: ChatAPI
    generalSettings: GeneralSettingsAPI
    library: LibraryAPI
    llm: LlmAPI
    mail: MailAPI
    memory: MemoryAPI
    messagePreferences: MessagePreferencesAPI
    notices: NoticesAPI
    notificationSettings: NotificationSettingsAPI
    research: ResearchAPI
    tasks: PluginTasksAPI
    sources: SourcesAPI
    timetable: TimetableAPI
    todos: TodosAPI
    weather: WeatherAPI
}

export const pluginPermissions: Record<keyof PluginServices, string> = {
    accounts: '账号状态与主题',
    appInfo: '应用信息',
    calendar: '日历',
    campusCard: '校园卡',
    chat: '聊天与会话记录',
    generalSettings: '通用设置',
    library: '图书馆',
    llm: 'LLM 设置',
    mail: '邮箱与发信',
    memory: '聊天记忆',
    messagePreferences: '消息偏好',
    notices: '通知与摘要',
    notificationSettings: '通知设置',
    research: '旦挞与检索设置',
    tasks: '后台任务',
    sources: '消息来源',
    timetable: '课表',
    todos: '待办',
    weather: '天气'
}

export const pluginPermissionDetails: Record<keyof PluginServices, string> = {
    accounts: '读取登录状态与学号，修改界面主题',
    appInfo: '读取应用版本号，并打开项目主页',
    calendar: '读取并修改你的日程',
    campusCard: '读取校园卡余额',
    chat: '读取全部聊天记录，发起对话，删除或清空会话',
    generalSettings: '修改通用设置（含开机启动、关闭行为）',
    library: '读取图书馆人数',
    llm: '读取模型配置（不含 API Key）',
    mail: '读取全部已授权邮箱的邮件与草稿，以你的身份发信，并可修改标记或删除邮件',
    memory: '读取、修改、导入导出或清空你的长期记忆',
    messagePreferences: '修改消息偏好',
    notices: '读取全部通知正文，修改已读与相关性，并触发摘要',
    notificationSettings: '修改通知设置',
    research: '读取或修改旦挞登录状态与检索设置',
    tasks: '把可取消的异步任务交给宿主执行：启动、找回、查询进度、取消',
    sources: '修改通知来源',
    timetable: '读取课表、设置开学日期，并打开教学大纲或课程回放',
    todos: '读取并修改待办',
    weather: '读取天气'
}

type ServiceMethod<T> = Extract<keyof T, string>
type PluginMember = {
    [S in keyof PluginServices]: `${S}.${ServiceMethod<PluginServices[S]>}`
}[keyof PluginServices]
export type PluginMethod<T extends PluginMember> = T extends `${infer S extends keyof PluginServices}.${infer M}`
    ? M extends keyof PluginServices[S] ? PluginServices[S][M] : never : never
export type PluginArguments<T extends PluginMember> = Parameters<Extract<PluginMethod<T>, (...args: never[]) => unknown>>
export type PluginReturn<T extends PluginMember> = ReturnType<Extract<PluginMethod<T>, (...args: never[]) => unknown>>
export type PluginOperation = Exclude<PluginMember, `${string}.on${string}`>
export type PluginEvent = Exclude<PluginMember, PluginOperation>

export const pluginOverrides = [
    'calendar.list', 'calendar.save', 'calendar.remove', 'calendar.syncExams',
    'chat.get', 'chat.send', 'chat.retry',
    'library.crowding', 'notices.list', 'notices.detail', 'notices.summarize',
    'timetable.cached', 'timetable.get', 'todos.list', 'todos.save', 'todos.remove', 'weather.forecast'
] as const satisfies readonly PluginOperation[]
export type PluginOverride = typeof pluginOverrides[number]

export const pluginBuiltinPages = ['dashboard', 'notices', 'chat', 'mail', 'calendar', 'todos'] as const
export const pluginBuiltinSettings = [
    'general', 'notifications', 'account', 'messages', 'sources', 'llm', 'research', 'mail', 'about'
] as const
export type BuiltinPage = typeof pluginBuiltinPages[number]
export type BuiltinSetting = typeof pluginBuiltinSettings[number]
export type PluginView = 'app' | 'titlebar' | `page.${BuiltinPage}` | `settings.${BuiltinSetting}`
export const pluginViews: readonly PluginView[] = [
    'app', 'titlebar', ...pluginBuiltinPages.map(id => `page.${id}` as const),
    ...pluginBuiltinSettings.map(id => `settings.${id}` as const)
]
export type PluginRoute = `page.${BuiltinPage}` | `settings.${BuiltinSetting | 'plugins'}` | `plugin.${string}`
export type PluginSurface = PluginView | `plugin.${string}` | 'operations'

export const iconNames = [
    'search', 'mail', 'refresh', 'reset', 'map-pin', 'external', 'chevron', 'user', 'notices', 'calendar',
    'plus', 'settings', 'processor', 'tag', 'panel', 'folder', 'sun', 'moon', 'monitor', 'check', 'arrow',
    'book', 'info', 'compass', 'close', 'minimize', 'maximize', 'restore', 'filter', 'clean', 'sparkles',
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

export interface PluginManifest {
    apiVersion: typeof pluginApiVersion
    id: string
    name: string
    version: string
    description?: string
    permissions: (keyof PluginServices)[]
    views?: Partial<Record<PluginView, string>>
    pages?: PluginPage[]
    operations?: { entry: string; overrides?: PluginOverride[]; commands?: string[]; tasks?: string[] }
}

export interface InstalledPlugin {
    manifest: PluginManifest
    enabled: boolean
}

export interface PluginState {
    installed: InstalledPlugin[]
    application: string | null
    safeMode: boolean
    issues: string[]
}

export interface MarketEntry {
    id: string
    name: string
    description: string
    repo: string
    author: string
}

export interface MarketState {
    /** 是否配置了市场地址；未配置时 UI 不渲染市场区块，也不报错。 */
    configured: boolean
    updatedAt: string | null
    entries: MarketEntry[]
    warnings: string[]
}

export interface PluginDownloadProgress {
    source: 'market' | 'url'
    received: number
    total: number | null
    attempt: number
    attempts: number
}

export interface PluginStorageBridge {
    get(pluginId: string, key: string): Promise<Result<unknown>>

    set(pluginId: string, key: string, value: unknown): Promise<Result<void>>

    delete(pluginId: string, key: string): Promise<Result<void>>

    clear(pluginId: string): Promise<Result<void>>

    keys(pluginId: string): Promise<Result<string[]>>
}

export interface PluginManagerAPI {
    get(): Promise<Result<PluginState>>

    market(force?: boolean): Promise<Result<MarketState>>

    stars(repo: string): Promise<Result<number | null>>

    installFromMarket(id: string): Promise<Result<PluginState>>

    cancelInstall(): Promise<void>

    onDownloadProgress(callback: (progress: PluginDownloadProgress) => void): () => void

    reload(): Promise<Result<PluginState>>

    installFromDirectory(): Promise<Result<PluginState | null>>

    installFromArchive(): Promise<Result<PluginState | null>>

    installFromUrl(url: string): Promise<Result<PluginState | null>>

    setEnabled(id: string, enabled: boolean): Promise<Result<PluginState>>

    selectApplication(id: string | null): Promise<Result<PluginState>>

    remove(id: string): Promise<Result<PluginState>>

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
    setup?: 'login' | 'preferences'
    calendarView?: CalendarView
    notice?: Notice | null
    mail?: MailItem | null
    pages?: PluginPageLink[]
}

export interface PluginDragRegion {
    x: number
    y: number
    width: number
    height: number
}

export function pluginOrigin(id: string) {
    return `${pluginScheme}://${id}`
}
