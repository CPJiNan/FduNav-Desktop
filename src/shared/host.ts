import type {Result} from './accounts'
import type {PluginServices} from './plugins'

export const hostChannels = {
    dailyReport: {
        view: 'daily:view',
        onChanged: 'daily:changed',
        settings: 'daily:settings',
        configure: 'daily:configure',
        generate: 'daily:generate',
        cancel: 'daily:cancel',
        decide: 'daily:decide',
        confirm: 'daily:confirm',
    },
    mail: {
        accounts: 'mail:accounts',
        saveAccount: 'mail:save-account',
        testAccount: 'mail:test-account',
        cancelSetup: 'mail:cancel-setup',
        setAgentAccess: 'mail:set-agent-access',
        removeAccount: 'mail:remove-account',
        folders: 'mail:folders',
        messages: 'mail:messages',
        overview: 'mail:overview',
        message: 'mail:message',
        setFlags: 'mail:set-flags',
        moveToTrash: 'mail:trash',
        downloadAttachment: 'mail:download-attachment',
        readAttachment: 'mail:read-attachment',
        drafts: 'mail:drafts',
        draft: 'mail:draft',
        saveDraft: 'mail:save-draft',
        releaseDraft: 'mail:release-draft',
        deleteDraft: 'mail:delete-draft',
        send: 'mail:send',
        openLink: 'mail:open-link',
    },
    library: {
        crowding: 'library:crowding',
    },
    campusCard: {
        balance: 'campus-card:balance',
        openRecords: 'campus-card:open-records',
    },
    weather: {
        forecast: 'weather:forecast',
    },
    memory: {
        get: 'memory:get',
        save: 'memory:save',
        remove: 'memory:remove',
        setEnabled: 'memory:set-enabled',
        importJson: 'memory:import',
        exportJson: 'memory:export',
    },
    chat: {
        get: 'chat:get',
        createSession: 'chat:create-session',
        selectSession: 'chat:select-session',
        renameSession: 'chat:rename-session',
        deleteSession: 'chat:delete-session',
        trace: 'chat:trace',
        traceEvent: 'chat:trace-event',
        sessionTrace: 'chat:session-trace',
        usage: 'chat:usage',
        undo: 'chat:undo',
        openSource: 'chat:open-source',
        send: 'chat:send',
        retry: 'chat:retry',
        cancel: 'chat:cancel',
        clear: 'chat:clear',
        decideSummary: 'chat:decide-summary',
        decideAction: 'chat:decide-action',
        onChanged: 'chat:changed',
    },
    app: {
        check: 'app:check-update',
        openBuilds: 'app:open-builds',
        get: 'app:info',
        openRepository: 'app:open-repository',
    },
    notificationSettings: {
        get: 'settings:get-notifications',
        setReminderMode: 'settings:set-notice-reminder-mode',
        setRefreshInterval: 'settings:set-notice-refresh-interval',
        setAutoSummary: 'settings:set-notice-auto-summary',
        setCalendarDefaultReminder: 'settings:set-calendar-default-reminder',
        setTodoDefaultReminder: 'settings:set-todo-default-reminder',
    },
    generalSettings: {
        get: 'settings:get-general',
        setLaunchAtLogin: 'settings:set-launch-at-login',
        setCloseAction: 'settings:set-close-action',
        setSidebar: 'settings:set-sidebar',
        onSidebarChanged: 'settings:sidebar-changed',
    },
    tasks: {
        start: 'plugins:tasks.start',
        list: 'plugins:tasks.list',
        get: 'plugins:tasks.get',
        cancel: 'plugins:tasks.cancel',
    },
    todos: {
        syncElearning: 'todos:sync-elearning',
        openElearning: 'todos:open-elearning',
        list: 'todos:list',
        save: 'todos:save',
        remove: 'todos:remove',
        onChanged: 'agenda:changed',
    },
    calendar: {
        list: 'calendar:list',
        save: 'calendar:save',
        saveMany: 'calendar:save-many',
        onChanged: 'agenda:changed',
        remove: 'calendar:remove',
        syncExams: 'calendar:sync-exams',
    },
    timetable: {
        cached: 'timetable:cached',
        get: 'timetable:get',
        setStartDate: 'timetable:set-start-date',
        openSyllabus: 'timetable:open-syllabus',
        openReplay: 'timetable:open-replay',
    },
    llm: {
        listProfiles: 'llm:list-profiles',
        activateProfile: 'llm:activate-profile',
        removeProfile: 'llm:remove-profile',
        get: 'llm:get',
        setEnabled: 'llm:set-enabled',
        save: 'llm:save',
        test: 'llm:test',
        models: 'llm:models',
    },
    research: {
        posts: 'treehole:posts',
        searchCandidates: 'treehole:search-candidates',
        floors: 'treehole:floors',
        image: 'treehole:image',
        get: 'research:get',
        save: 'research:save',
        login: 'research:campus-login',
        logout: 'research:campus-logout',
    },
    sources: {
        list: 'sources:list',
        setEnabled: 'sources:set-enabled',
        reorder: 'sources:reorder',
    },
    messagePreferences: {
        get: 'preferences:get-messages',
        save: 'preferences:set-messages',
        onChanged: 'preferences:messages-changed',
    },
    notices: {
        unreadState: 'notices:unread-state',
        onUnreadChanged: 'notices:unread-changed',
        onChanged: 'notices:changed',
        summaryQueue: 'notices:summary-queue',
        enqueueSummaries: 'notices:enqueue-summaries',
        cancelSummaries: 'notices:cancel-summaries',
        clearSummaryQueue: 'notices:clear-summary-queue',
        removeSummaries: 'notices:remove-summaries',
        getNotice: 'notices:get',
        markRead: 'notices:mark-read',
        markManyRead: 'notices:mark-many-read',
        setRelevance: 'notices:set-relevance',
        onSummaryQueueChanged: 'notices:summary-queue-changed',
        list: 'notices:list',
        detail: 'notices:detail',
        summarize: 'notices:summary',
        image: 'notices:image',
        openSource: 'notices:open-source',
        openAttachment: 'notices:open-attachment',
    },
    accounts: {
        getState: 'account:state',
        onChanged: 'account:changed',
        login: 'account:login',
        verify: 'account:verify',
        logout: 'account:logout',
        getTheme: 'preferences:get-theme',
        onThemeChanged: 'theme:changed',
        setTheme: 'preferences:set-theme',
    },
    plugins: {
        openWidget: 'plugins:widgets',
        getGithubProxy: 'plugins:get-github-proxy',
        testGithubProxy: 'plugins:test-github-proxy',
        setGithubProxy: 'plugins:set-github-proxy',
        checkUpdates: 'plugins:check-updates',
        updatePlugin: 'plugins:update',
        get: 'plugins:get',
        hasReadme: 'plugins:has-readme',
        readme: 'plugins:readme',
        openLink: 'plugins:open-link',
        reload: 'plugins:reload',
        market: 'plugins:market',
        stars: 'plugins:stars',
        installFromMarket: 'plugins:install-market',
        cancelInstall: 'plugins:cancel-install',
        installFromDirectory: 'plugins:install-directory',
        installFromArchive: 'plugins:install-archive',
        installFromUrl: 'plugins:install-url',
        onDownloadProgress: 'plugins:download-progress',
        setEnabled: 'plugins:set-enabled',
        selectApplication: 'plugins:select-application',
        remove: 'plugins:remove',
        openManager: 'plugins:open-manager',
        onOpenManager: 'plugins:open-manager',
        onNavigateMain: 'plugins:navigate-main',
        enterSafeMode: 'plugins:enter-safe-mode',
        exitSafeMode: 'plugins:exit-safe-mode',
    },
} as const satisfies { [S in keyof PluginServices]: Record<keyof PluginServices[S], string> }

type Member = {
    [S in keyof PluginServices]: {
        [K in keyof PluginServices[S] & string as `${S}.${K}`]: PluginServices[S][K]
    }
}
type Methods = { [S in keyof Member]: keyof Member[S] }[keyof Member]
type Method<K extends Methods> = K extends `${infer S extends keyof Member}.${string}`
    ? Extract<Member[S][K & keyof Member[S]], (...args: never[]) => unknown> : never

const pack = {
    'memory.importJson': (json, username) => ({json, username}),
    'chat.renameSession': (id, title) => ({id, title}),
    'chat.traceEvent': (turnId, eventId) => ({turnId, eventId}),
    'chat.undo': (turnId, requestId) => ({turnId, requestId}),
    'chat.send': (text, options) => ({text, sourceMode: options.sourceMode}),
    'chat.retry': (turnId, text) => ({turnId, text}),
    'chat.decideSummary': (turnId, requestId, allow) => ({turnId, requestId, allow}),
    'chat.decideAction': (turnId, requestId, allow) => ({turnId, requestId, allow}),
    'research.searchCandidates': (query, accurate, offset, endTime) => ({query, accurate, offset, endTime}),
    'research.floors': (id, offset) => ({id, offset}),
    'sources.setEnabled': (id, enabled) => ({id, enabled}),
    'notices.setRelevance': (notice, relevance) => ({...notice, relevance}),
    'notices.summarize': (notice, force = false) => ({...notice, force}),
    'plugins.openWidget': (pluginId, id) => ({pluginId, action: 'open', input: {id}}),
    'plugins.readme': id => ({id}),
    'plugins.market': force => (force === true),
    'plugins.installFromMarket': id => ({id}),
    'plugins.setEnabled': (id, enabled) => ({id, enabled}),
    'plugins.checkUpdates': force => (force === true),
    'plugins.updatePlugin': (id, version) => ({id, version}),
} satisfies { [K in Methods]?: (...args: Parameters<Method<K>>) => unknown }

const fixedDomains = ['accounts', 'app', 'plugins', 'tasks'] as const
const fixedMethods = ['research.login', 'research.logout', 'research.save', 'mail.saveAccount', 'mail.testAccount',
    'mail.removeAccount', 'mail.cancelSetup', 'llm.save', 'llm.test', 'llm.models',
    'llm.activateProfile', 'llm.removeProfile'] as const

export type OverrideName = Exclude<Methods, `${string}.on${string}` |
    `${typeof fixedDomains[number]}.${string}` | typeof fixedMethods[number]>
export type OverrideInput<K extends OverrideName> = K extends keyof typeof pack
    ? ReturnType<typeof pack[K]> : Parameters<Method<K>>[0]
export type OverrideReturn<K extends OverrideName> = ReturnType<Method<K>>

export const operations = new Map<string, string>()
for (const [service, methods] of Object.entries(hostChannels)) {
    for (const [key, channel] of Object.entries(methods)) {
        if (!key.startsWith('on')) operations.set(channel, service + '.' + key)
    }
}

export function canOverride(name: string): name is OverrideName {
    return [...operations.values()].includes(name) && !fixedDomains.some(domain => name.startsWith(domain + '.')) &&
        !fixedMethods.some(method => method === name)
}

export function createHost(invoke: (channel: string, input?: unknown) => Promise<Result<unknown>>,
                           on: (channel: string, listener: (value: unknown) => void) => () => void): PluginServices {
    const groups = Object.entries(hostChannels).map(([service, methods]) => {
        const members = Object.entries(methods).map(([key, channel]) => {
            if (key.startsWith('on')) return [key, (listener: (value: unknown) => void) => on(channel, listener)]
            const name = service + '.' + key
            const encode = pack[name as keyof typeof pack] as ((...args: unknown[]) => unknown) | undefined
            return [key, (...args: unknown[]) => invoke(channel, encode ? encode(...args) : args[0])]
        })
        return [service, Object.fromEntries(members)]
    })
    return Object.fromEntries(groups)
}
