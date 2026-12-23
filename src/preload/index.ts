import {contextBridge, ipcRenderer, type IpcRendererEvent} from 'electron'
import type {AccountAPI} from '../shared/accounts'
import type {NoticesAPI, SummaryTask} from '../shared/notices'
import type {MessagePreferences, MessagePreferencesAPI} from '../shared/message-preferences'
import type {SourcesAPI} from '../shared/sources'
import type {LlmAPI, LlmProfilesAPI, LlmSettingsInput} from '../shared/llm'
import type {TimetableAPI} from '../shared/timetable'
import type {CalendarAPI} from '../shared/calendar'
import type {PluginWidgetBridge, WidgetNavigateEvent, WidgetState} from '../shared/plugin-widgets'
import type {NativeHelperDetails, PluginNativeHelperBridge} from '../shared/plugin-native-helper'
import type {PluginLlmBridge, PluginLlmDelta} from '../shared/plugin-llm'
import type {PluginTasksAPI} from '../shared/plugin-tasks'
import type {TodosAPI} from '../shared/todos'
import type {GeneralSettingsAPI, SidebarItem} from '../shared/general-settings'
import type {NotificationSettingsAPI} from '../shared/notification-settings'
import type {AppInfoAPI, AppUpdatesAPI} from '../shared/app-info'
import type {MemoryAPI} from '../shared/memory'
import type {ChatAPI, ChatPushState} from '../shared/chat'
import type {CampusCardAPI} from '../shared/campus-card'
import type {LibraryAPI} from '../shared/library'
import type {WeatherAPI} from '../shared/weather'
import type {MailAPI} from '../shared/mail'
import type {ResearchAPI} from '../shared/research'
import type {
    OpenPluginManagerEvent,
    PluginAccessBridge,
    PluginDownloadProgress,
    PluginManagerAPI,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    PluginUpdatesAPI,
    WindowControlsAPI
} from '../shared/plugins'

const daily: import('../shared/daily-report').DailyAPI = {
    view: date => ipcRenderer.invoke('daily:view', date),
    onChanged: callback => {
        const listener = () => {
            callback();
        }
        ipcRenderer.on('daily:changed', listener)
        return () => ipcRenderer.removeListener('daily:changed', listener)
    },
    settings: () => ipcRenderer.invoke('daily:settings'),
    configure: value => ipcRenderer.invoke('daily:configure', value),
    generate: () => ipcRenderer.invoke('daily:generate'),
    cancel: () => ipcRenderer.invoke('daily:cancel'),
    decide: input => ipcRenderer.invoke('daily:decide', input),
    confirm: input => ipcRenderer.invoke('daily:confirm', input)
}

const mail: MailAPI = {
    accounts: () => ipcRenderer.invoke('mail:accounts'),
    saveAccount: input => ipcRenderer.invoke('mail:save-account', input),
    testAccount: input => ipcRenderer.invoke('mail:test-account', input),
    cancelSetup: () => ipcRenderer.invoke('mail:cancel-setup'),
    setAgentAccess: input => ipcRenderer.invoke('mail:set-agent-access', input),
    removeAccount: id => ipcRenderer.invoke('mail:remove-account', id),
    folders: ids => ipcRenderer.invoke('mail:folders', ids),
    messages: input => ipcRenderer.invoke('mail:messages', input),
    overview: refresh => ipcRenderer.invoke('mail:overview', refresh),
    message: input => ipcRenderer.invoke('mail:message', input),
    setFlags: input => ipcRenderer.invoke('mail:set-flags', input),
    moveToTrash: id => ipcRenderer.invoke('mail:trash', id),
    downloadAttachment: input => ipcRenderer.invoke('mail:download-attachment', input),
    readAttachment: input => ipcRenderer.invoke('mail:read-attachment', input),
    drafts: () => ipcRenderer.invoke('mail:drafts'),
    draft: id => ipcRenderer.invoke('mail:draft', id),
    saveDraft: input => ipcRenderer.invoke('mail:save-draft', input),
    releaseDraft: id => ipcRenderer.invoke('mail:release-draft', id),
    deleteDraft: id => ipcRenderer.invoke('mail:delete-draft', id),
    send: input => ipcRenderer.invoke('mail:send', input),
    openLink: url => ipcRenderer.invoke('mail:open-link', url),
}

const library: LibraryAPI = {
    crowding: refresh => ipcRenderer.invoke('library:crowding', refresh),
}

const campusCard: CampusCardAPI = {
    balance: refresh => ipcRenderer.invoke('campus-card:balance', refresh),
    openRecords: () => ipcRenderer.invoke('campus-card:open-records'),
}

const weather: WeatherAPI = {
    forecast: refresh => ipcRenderer.invoke('weather:forecast', refresh),
}

const memory: MemoryAPI = {
    get: () => ipcRenderer.invoke('memory:get'),
    save: input => ipcRenderer.invoke('memory:save', input),
    remove: id => ipcRenderer.invoke('memory:remove', id),
    setEnabled: enabled => ipcRenderer.invoke('memory:set-enabled', enabled),
    importJson: (json, username) => ipcRenderer.invoke('memory:import', {json, username}),
    exportJson: () => ipcRenderer.invoke('memory:export'),
}

const chat: ChatAPI = {
    get: () => ipcRenderer.invoke('chat:get'),
    createSession: () => ipcRenderer.invoke('chat:create-session'),
    selectSession: id => ipcRenderer.invoke('chat:select-session', id),
    renameSession: (id, title) => ipcRenderer.invoke('chat:rename-session', {id, title}),
    deleteSession: id => ipcRenderer.invoke('chat:delete-session', id),
    trace: turnId => ipcRenderer.invoke('chat:trace', turnId),
    traceEvent: (turnId, eventId) => ipcRenderer.invoke('chat:trace-event', {turnId, eventId}),
    sessionTrace: () => ipcRenderer.invoke('chat:session-trace'),
    usage: () => ipcRenderer.invoke('chat:usage'),
    undo: (turnId, requestId) => ipcRenderer.invoke('chat:undo', {turnId, requestId}),
    openSource: url => ipcRenderer.invoke('chat:open-source', url),
    send: (text, options) => ipcRenderer.invoke('chat:send', {text, sourceMode: options.sourceMode}),
    retry: (turnId, text) => ipcRenderer.invoke('chat:retry', {turnId, text}),
    cancel: () => ipcRenderer.invoke('chat:cancel'),
    clear: () => ipcRenderer.invoke('chat:clear'),
    decideSummary: (turnId, requestId, allow) => ipcRenderer.invoke('chat:decide-summary', {turnId, requestId, allow}),
    decideAction: (turnId, requestId, allow) => ipcRenderer.invoke('chat:decide-action', {turnId, requestId, allow}),
    onChanged: callback => {
        const listener = (_event: IpcRendererEvent, state: ChatPushState) => {
            callback(state);
        }
        ipcRenderer.on('chat:changed', listener)
        return () => ipcRenderer.removeListener('chat:changed', listener)
    },
}

const appInfo: AppInfoAPI = {
    get: () => ipcRenderer.invoke('app:info'),
    openRepository: () => ipcRenderer.invoke('app:open-repository'),
}

const notificationSettings: NotificationSettingsAPI = {
    get: () => ipcRenderer.invoke('settings:get-notifications'),
    setReminderMode: mode => ipcRenderer.invoke('settings:set-notice-reminder-mode', mode),
    setRefreshInterval: interval => ipcRenderer.invoke('settings:set-notice-refresh-interval', interval),
    setAutoSummary: enabled => ipcRenderer.invoke('settings:set-notice-auto-summary', enabled),
    setCalendarDefaultReminder: minutes => ipcRenderer.invoke('settings:set-calendar-default-reminder', minutes),
    setTodoDefaultReminder: minutes => ipcRenderer.invoke('settings:set-todo-default-reminder', minutes),
}

const generalSettings: GeneralSettingsAPI = {
    get: () => ipcRenderer.invoke('settings:get-general'),
    setLaunchAtLogin: enabled => ipcRenderer.invoke('settings:set-launch-at-login', enabled),
    setCloseAction: action => ipcRenderer.invoke('settings:set-close-action', action),
    setSidebar: items => ipcRenderer.invoke('settings:set-sidebar', items),
    onSidebarChanged: callback => {
        const listener = (_event: IpcRendererEvent, items: SidebarItem[]) => {
            callback(items);
        }
        ipcRenderer.on('settings:sidebar-changed', listener)
        return () => ipcRenderer.removeListener('settings:sidebar-changed', listener)
    },
}

const tasks: PluginTasksAPI = {
    start: input => ipcRenderer.invoke('plugins:tasks.start', input),
    list: pluginId => ipcRenderer.invoke('plugins:tasks.list', pluginId),
    get: input => ipcRenderer.invoke('plugins:tasks.get', input),
    cancel: input => ipcRenderer.invoke('plugins:tasks.cancel', input),
    take: pluginId => ipcRenderer.invoke('plugins:tasks.take', pluginId),
    progress: input => ipcRenderer.invoke('plugins:tasks.progress', input),
    finish: input => ipcRenderer.invoke('plugins:tasks.finish', input),
}
const todos: TodosAPI = {
    syncElearning: interactive => ipcRenderer.invoke('todos:sync-elearning', interactive),
    openElearning: id => ipcRenderer.invoke('todos:open-elearning', id),
    list: () => ipcRenderer.invoke('todos:list'),
    save: input => ipcRenderer.invoke('todos:save', input),
    remove: id => ipcRenderer.invoke('todos:remove', id),
    onChanged: callback => {
        const listener = () => {
            callback()
        }
        ipcRenderer.on('agenda:changed', listener)
        return () => ipcRenderer.removeListener('agenda:changed', listener)
    },
}

const calendar: CalendarAPI = {
    list: () => ipcRenderer.invoke('calendar:list'),
    save: input => ipcRenderer.invoke('calendar:save', input),
    saveMany: input => ipcRenderer.invoke('calendar:save-many', input),
    onChanged: callback => {
        const listener = () => {
            callback()
        }
        ipcRenderer.on('agenda:changed', listener)
        return () => ipcRenderer.removeListener('agenda:changed', listener)
    },
    remove: id => ipcRenderer.invoke('calendar:remove', id),
    syncExams: () => ipcRenderer.invoke('calendar:sync-exams'),
}

const timetable: TimetableAPI = {
    cached: () => ipcRenderer.invoke('timetable:cached'),
    get: options => ipcRenderer.invoke('timetable:get', options),
    setStartDate: date => ipcRenderer.invoke('timetable:set-start-date', date),
    openSyllabus: courseId => ipcRenderer.invoke('timetable:open-syllabus', courseId),
    openReplay: courseId => ipcRenderer.invoke('timetable:open-replay', courseId),
}

function activeLlmInput(input: LlmSettingsInput): LlmSettingsInput {
    if ('profileId' in input || 'profileName' in input) throw new Error('该入口仅可访问当前配置。')
    return input
}

const llm: LlmAPI = {
    get: () => ipcRenderer.invoke('llm:get'),
    setEnabled: enabled => ipcRenderer.invoke('llm:set-enabled', enabled),
    save: input => ipcRenderer.invoke('llm:save', activeLlmInput(input)),
    test: input => ipcRenderer.invoke('llm:test', activeLlmInput(input)),
    models: input => ipcRenderer.invoke('llm:models', activeLlmInput(input)),
}

const research: ResearchAPI = {
    posts: before => ipcRenderer.invoke('treehole:posts', before),
    searchCandidates: (query, accurate, offset, endTime) =>
        ipcRenderer.invoke('treehole:search-candidates', {query, accurate, offset, endTime}),
    floors: (id, offset) => ipcRenderer.invoke('treehole:floors', {id, offset}),
    image: url => ipcRenderer.invoke('treehole:image', url),
    get: () => ipcRenderer.invoke('research:get'),
    save: input => ipcRenderer.invoke('research:save', input),
    login: input => ipcRenderer.invoke('research:campus-login', input),
    logout: () => ipcRenderer.invoke('research:campus-logout'),
}

const sources: SourcesAPI = {
    list: () => ipcRenderer.invoke('sources:list'),
    setEnabled: (id, enabled) => ipcRenderer.invoke('sources:set-enabled', {id, enabled}),
    reorder: ids => ipcRenderer.invoke('sources:reorder', ids),
}

const messagePreferences: MessagePreferencesAPI = {
    get: () => ipcRenderer.invoke('preferences:get-messages'),
    save: input => ipcRenderer.invoke('preferences:set-messages', input),
    onChanged: callback => {
        const listener = (_event: IpcRendererEvent, value: MessagePreferences) => {
            callback(value);
        }
        ipcRenderer.on('preferences:messages-changed', listener)
        return () => ipcRenderer.removeListener('preferences:messages-changed', listener)
    },
}

const notices: NoticesAPI = {
    unreadState: () => ipcRenderer.invoke('notices:unread-state'),
    onUnreadChanged: callback => {
        const listener = (_event: IpcRendererEvent, state: {
            username: string | null;
            unread: boolean
        }) => {
            callback(state);
        }
        ipcRenderer.on('notices:unread-changed', listener)
        return () => ipcRenderer.removeListener('notices:unread-changed', listener)
    },
    onChanged: callback => {
        const listener = () => {
            callback();
        }
        ipcRenderer.on('notices:changed', listener)
        return () => ipcRenderer.removeListener('notices:changed', listener)
    },
    summaryQueue: () => ipcRenderer.invoke('notices:summary-queue'),
    enqueueSummaries: notices => ipcRenderer.invoke('notices:enqueue-summaries', notices),
    cancelSummaries: ids => ipcRenderer.invoke('notices:cancel-summaries', ids),
    clearSummaryQueue: () => ipcRenderer.invoke('notices:clear-summary-queue'),
    removeSummaries: ids => ipcRenderer.invoke('notices:remove-summaries', ids),
    getNotice: notice => ipcRenderer.invoke('notices:get', notice),
    markRead: notice => ipcRenderer.invoke('notices:mark-read', notice),
    markManyRead: notices => ipcRenderer.invoke('notices:mark-many-read', notices),
    setRelevance: (notice, relevance) => ipcRenderer.invoke('notices:set-relevance', {...notice, relevance}),
    onSummaryQueueChanged: callback => {
        const listener = (_event: IpcRendererEvent, tasks: SummaryTask[]) => {
            callback(tasks);
        }
        ipcRenderer.on('notices:summary-queue-changed', listener)
        return () => ipcRenderer.removeListener('notices:summary-queue-changed', listener)
    },
    list: refresh => ipcRenderer.invoke('notices:list', refresh),
    detail: notice => ipcRenderer.invoke('notices:detail', notice),
    summarize: (notice, force = false) => ipcRenderer.invoke('notices:summary', {...notice, force}),
    image: notice => ipcRenderer.invoke('notices:image', notice),
    openSource: notice => ipcRenderer.invoke('notices:open-source', notice),
    openAttachment: notice => ipcRenderer.invoke('notices:open-attachment', notice),
}

const accounts: AccountAPI = {
    getState: () => ipcRenderer.invoke('account:state'),
    login: input => ipcRenderer.invoke('account:login', input),
    verify: () => ipcRenderer.invoke('account:verify'),
    logout: () => ipcRenderer.invoke('account:logout'),
    getTheme: () => ipcRenderer.invoke('preferences:get-theme'),
    setTheme: theme => ipcRenderer.invoke('preferences:set-theme', theme),
}

const plugins: PluginManagerAPI = {
    get: startup => ipcRenderer.invoke('plugins:get', startup),
    hasReadme: id => ipcRenderer.invoke('plugins:has-readme', id),
    readme: id => ipcRenderer.invoke('plugins:readme', {id}),
    openLink: url => ipcRenderer.invoke('plugins:open-link', url),
    reload: () => ipcRenderer.invoke('plugins:reload'),
    market: force => ipcRenderer.invoke('plugins:market', force === true),
    stars: repo => ipcRenderer.invoke('plugins:stars', repo),
    installFromMarket: id => ipcRenderer.invoke('plugins:install-market', {id}),
    cancelInstall: () => ipcRenderer.invoke('plugins:cancel-install'),
    installFromDirectory: () => ipcRenderer.invoke('plugins:install-directory'),
    installFromArchive: () => ipcRenderer.invoke('plugins:install-archive'),
    installFromUrl: url => ipcRenderer.invoke('plugins:install-url', url),
    onDownloadProgress: callback => {
        const listener = (_event: IpcRendererEvent, progress: PluginDownloadProgress) => {
            callback(progress);
        }
        ipcRenderer.on('plugins:download-progress', listener)
        return () => ipcRenderer.removeListener('plugins:download-progress', listener)
    },
    setEnabled: (id, enabled) => ipcRenderer.invoke('plugins:set-enabled', {id, enabled}),
    selectApplication: id => ipcRenderer.invoke('plugins:select-application', id),
    remove: id => ipcRenderer.invoke('plugins:remove', id),
    openManager: options => ipcRenderer.invoke('plugins:open-manager', options),
    onOpenManager: callback => {
        const listener = (_event: IpcRendererEvent, options: OpenPluginManagerEvent) => {
            callback(options);
        }
        ipcRenderer.on('plugins:open-manager', listener)
        return () => ipcRenderer.removeListener('plugins:open-manager', listener)
    },
    onNavigateMain: callback => {
        const listener = (_event: IpcRendererEvent, event: WidgetNavigateEvent) => {
            callback(event)
        }
        ipcRenderer.on('plugins:navigate-main', listener)
        return () => ipcRenderer.removeListener('plugins:navigate-main', listener)
    },
    enterSafeMode: () => ipcRenderer.invoke('plugins:enter-safe-mode'),
    exitSafeMode: () => ipcRenderer.invoke('plugins:exit-safe-mode'),
}

const widgetRenderer = process.argv.includes('--fdunav-plugin-widget')
const widgetPermissions = new Set(process.argv.find(value => value.startsWith('--fdunav-widget-permissions='))
    ?.slice('--fdunav-widget-permissions='.length).split(',') ?? [])
const pluginWidgets: PluginWidgetBridge = {
    widget: widgetRenderer,
    context: () => ipcRenderer.invoke('plugins:widget-context'),
    invoke: (pluginId, action, input) => ipcRenderer.invoke('plugins:widgets', {pluginId, action, input}),
    onChanged: callback => {
        const listener = (_event: IpcRendererEvent, state: WidgetState) => {
            callback(state)
        }
        ipcRenderer.on('plugins:widget-changed', listener)
        return () => ipcRenderer.removeListener('plugins:widget-changed', listener)
    }
}
contextBridge.exposeInMainWorld('pluginWidgets', pluginWidgets)

if (!widgetRenderer && process.isMainFrame) {
    contextBridge.exposeInMainWorld('appUpdates', {
        check: () => ipcRenderer.invoke('app:check-update'),
        openBuilds: () => ipcRenderer.invoke('app:open-builds')
    } satisfies AppUpdatesAPI)
}

const pluginNativeHelper: PluginNativeHelperBridge = {
    async llm(pluginId, action, target) {
        const result = await ipcRenderer.invoke('plugins:helper-llm', {pluginId, action, target})
        if (!result.ok) throw new Error(result.error)
        return result.data
    },
    onConsent(listener) {
        let active: MessagePort | undefined
        const receive = (event: IpcRendererEvent, details: NativeHelperDetails) => {
            const port = event.ports[0]
            if (!port) return
            active?.close()
            active = port
            port.addEventListener('close', () => {
                if (active !== port) return
                active = undefined
                listener(null)
            }, {once: true})
            port.start()
            port.postMessage('ready')
            listener({...details, decide(allowed) {
                if (active !== port) return
                active = undefined
                port.postMessage(allowed === true)
                port.close()
                listener(null)
            }})
        }
        ipcRenderer.on('plugins:helper-consent', receive)
        return () => {
            ipcRenderer.removeListener('plugins:helper-consent', receive)
            const port = active
            active = undefined
            port?.close()
        }
    },
    async invoke(pluginId, action) {
        const result = await ipcRenderer.invoke('plugins:native-helper', {pluginId, action})
        return result.ok ? result.data : {ok: false, code: 'denied', error: result.error}
    }
}
if (!widgetRenderer) {
    pluginNativeHelper.list = () => ipcRenderer.invoke('plugins:native-helper-list')
    pluginNativeHelper.revoke = pluginId => ipcRenderer.invoke('plugins:native-helper-revoke', pluginId)
}
contextBridge.exposeInMainWorld('pluginNativeHelper', pluginNativeHelper)

const pluginLlm: PluginLlmBridge = {
    invoke: (pluginId, action, input) => ipcRenderer.invoke('plugins:llm-generate', {pluginId, action, input}),
    onDelta: callback => {
        const listener = (_event: IpcRendererEvent, delta: PluginLlmDelta) => {
            callback(delta)
        }
        ipcRenderer.on('plugins:llm-delta', listener)
        return () => ipcRenderer.removeListener('plugins:llm-delta', listener)
    }
}
if (!widgetRenderer || widgetPermissions.has('llmGenerate')) contextBridge.exposeInMainWorld('pluginLlm', pluginLlm)

const services: PluginServices = {
    accounts, appInfo, calendar, campusCard, chat, dailyReport: daily, generalSettings, library, llm, mail, memory,
    messagePreferences, notices, tasks, notificationSettings, plugins, research, sources, timetable, todos, weather
}
const widgetServices: Record<string, object> = Object.fromEntries(Object.entries(services).filter(([name]) => widgetPermissions.has(name)))
if (widgetPermissions.has('plugins')) widgetServices.plugins = {
    get: startup => plugins.get(startup),
    hasReadme: id => plugins.hasReadme(id),
    readme: id => plugins.readme(id),
    openLink: url => plugins.openLink(url),
    market: force => plugins.market(force),
    stars: repo => plugins.stars(repo)
} satisfies Pick<PluginManagerAPI, 'get' | 'hasReadme' | 'readme' | 'openLink' | 'market' | 'stars'>
if (widgetPermissions.has('tasks')) widgetServices.tasks = {
    start: input => tasks.start(input),
    list: pluginId => tasks.list(pluginId),
    get: input => tasks.get(input),
    cancel: input => tasks.cancel(input)
} satisfies Pick<PluginTasksAPI, 'start' | 'list' | 'get' | 'cancel'>
if (!widgetRenderer) {
    const llmProfiles: LlmProfilesAPI = {
        save: input => ipcRenderer.invoke('llm:save', input),
        test: input => ipcRenderer.invoke('llm:test', input),
        models: input => ipcRenderer.invoke('llm:models', input),
        listProfiles: () => ipcRenderer.invoke('llm:list-profiles'),
        activateProfile: id => ipcRenderer.invoke('llm:activate-profile', id),
        removeProfile: id => ipcRenderer.invoke('llm:remove-profile', id)
    }
    contextBridge.exposeInMainWorld('llmProfiles', llmProfiles)
    const pluginUpdates: PluginUpdatesAPI = {
        getGithubProxy: () => ipcRenderer.invoke('plugins:get-github-proxy'),
        testGithubProxy: proxy => ipcRenderer.invoke('plugins:test-github-proxy', proxy),
        setGithubProxy: proxy => ipcRenderer.invoke('plugins:set-github-proxy', proxy),
        checkUpdates: force => ipcRenderer.invoke('plugins:check-updates', force === true),
        updatePlugin: (id, version) => ipcRenderer.invoke('plugins:update', {id, version})
    }
    contextBridge.exposeInMainWorld('pluginUpdates', pluginUpdates)
}
contextBridge.exposeInMainWorld('fdunavServices', widgetRenderer ? widgetServices : services)

const pluginAccess: PluginAccessBridge = {
    access: (pluginId, action, input) => ipcRenderer.invoke('plugins:access', {pluginId, action, input}),
}
if (!widgetRenderer || process.argv.includes('--fdunav-widget-access')) contextBridge.exposeInMainWorld('pluginAccess', pluginAccess)

const pluginStorage: PluginStorageBridge = {
    get: (pluginId, key) => ipcRenderer.invoke('plugins:storage-get', {id: pluginId, key}),
    set: (pluginId, key, value) => ipcRenderer.invoke('plugins:storage-set', {id: pluginId, key, value}),
    delete: (pluginId, key) => ipcRenderer.invoke('plugins:storage-delete', {id: pluginId, key}),
    clear: pluginId => ipcRenderer.invoke('plugins:storage-clear', {id: pluginId}),
    keys: pluginId => ipcRenderer.invoke('plugins:storage-keys', {id: pluginId})
}
contextBridge.exposeInMainWorld('pluginStorage', pluginStorage)

const pluginSecrets: PluginSecretsBridge = {
    get: (pluginId, key) => ipcRenderer.invoke('plugins:secret-get', {id: pluginId, key}),
    set: (pluginId, key, value) => ipcRenderer.invoke('plugins:secret-set', {id: pluginId, key, value}),
    delete: (pluginId, key) => ipcRenderer.invoke('plugins:secret-delete', {id: pluginId, key}),
    clear: pluginId => ipcRenderer.invoke('plugins:secret-clear', {id: pluginId}),
    keys: pluginId => ipcRenderer.invoke('plugins:secret-keys', {id: pluginId})
}
contextBridge.exposeInMainWorld('pluginSecrets', pluginSecrets)

const windowControls: WindowControlsAPI = {
    minimize: () => {
        ipcRenderer.send('window:minimize');
    },
    toggleMaximize: () => {
        ipcRenderer.send('window:toggle-maximize');
    },
    close: () => {
        ipcRenderer.send('window:close');
    },
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChanged: (callback: (maximized: boolean) => void) => {
        const listener = (_event: IpcRendererEvent, maximized: boolean) => {
            callback(maximized);
        }
        ipcRenderer.on('window:maximized-changed', listener)
        return () => ipcRenderer.removeListener('window:maximized-changed', listener)
    },
}
if (!widgetRenderer) contextBridge.exposeInMainWorld('windowControls', windowControls)
