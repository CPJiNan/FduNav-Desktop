import type {PluginManifest, PluginPermission} from '../shared/plugins'

const serviceChannels: ReadonlyArray<readonly [PluginPermission, readonly string[]]> = [
    ['accounts', ['account:state', 'account:login', 'account:verify', 'account:logout', 'preferences:get-theme', 'preferences:set-theme']],
    ['appInfo', ['app:info', 'app:open-repository']],
    ['calendar', ['calendar:list', 'calendar:save', 'calendar:save-many', 'calendar:remove', 'calendar:sync-exams']],
    ['todos', ['todos:list', 'todos:save', 'todos:remove', 'todos:sync-elearning', 'todos:open-elearning']],
    ['timetable', ['timetable:cached', 'timetable:get', 'timetable:set-start-date', 'timetable:open-syllabus', 'timetable:open-replay']],
    ['llm', ['llm:get', 'llm:save', 'llm:set-enabled', 'llm:test', 'llm:models']],
    ['dailyReport', ['daily:view', 'daily:settings', 'daily:configure', 'daily:generate', 'daily:cancel', 'daily:decide', 'daily:confirm']],
    ['memory', ['memory:get', 'memory:save', 'memory:remove', 'memory:set-enabled', 'memory:import', 'memory:export']],
    ['sources', ['sources:list', 'sources:set-enabled', 'sources:reorder']],
    ['research', ['research:get', 'research:save', 'research:campus-login', 'research:campus-logout', 'treehole:posts', 'treehole:search-candidates', 'treehole:floors', 'treehole:image']],
    ['chat', ['chat:get', 'chat:create-session', 'chat:select-session', 'chat:rename-session', 'chat:delete-session', 'chat:trace',
        'chat:trace-event', 'chat:session-trace', 'chat:usage', 'chat:undo', 'chat:open-source', 'chat:send', 'chat:retry',
        'chat:cancel', 'chat:clear', 'chat:decide-summary', 'chat:decide-action']],
    ['notices', ['notices:unread-state', 'notices:get', 'notices:summary-queue', 'notices:enqueue-summaries', 'notices:cancel-summaries',
        'notices:clear-summary-queue', 'notices:remove-summaries', 'notices:mark-read', 'notices:mark-many-read', 'notices:set-relevance',
        'notices:list', 'notices:detail', 'notices:summary', 'notices:image', 'notices:open-source', 'notices:open-attachment']],
    ['mail', ['mail:accounts', 'mail:save-account', 'mail:test-account', 'mail:cancel-setup', 'mail:set-agent-access', 'mail:remove-account',
        'mail:folders', 'mail:messages', 'mail:overview', 'mail:message', 'mail:set-flags', 'mail:trash', 'mail:download-attachment',
        'mail:read-attachment', 'mail:drafts', 'mail:draft', 'mail:save-draft', 'mail:release-draft', 'mail:delete-draft', 'mail:send', 'mail:open-link']],
    ['library', ['library:crowding']],
    ['campusCard', ['campus-card:balance', 'campus-card:open-records']],
    ['weather', ['weather:forecast']],
    ['generalSettings', ['settings:get-general', 'settings:set-launch-at-login', 'settings:set-close-action', 'settings:set-sidebar']],
    ['notificationSettings', ['settings:get-notifications', 'settings:set-notice-reminder-mode', 'settings:set-notice-refresh-interval',
        'settings:set-notice-auto-summary', 'settings:set-calendar-default-reminder', 'settings:set-todo-default-reminder']],
    ['messagePreferences', ['preferences:get-messages', 'preferences:set-messages']],
    ['plugins', ['plugins:get', 'plugins:has-readme', 'plugins:readme', 'plugins:open-link', 'plugins:market', 'plugins:stars']]
]

const permissions = new Map(serviceChannels.flatMap(([permission, channels]) => channels.map(channel => [channel, permission] as const)))
const readChannels = new Set([
    'account:state', 'preferences:get-theme', 'preferences:get-messages', 'app:info', 'calendar:list',
    'todos:list', 'timetable:cached', 'settings:get-general', 'settings:get-notifications', 'llm:get',
    'daily:view', 'daily:settings', 'memory:get', 'memory:export', 'sources:list', 'research:get',
    'chat:get', 'chat:trace', 'chat:trace-event', 'chat:session-trace', 'chat:usage',
    'notices:unread-state', 'notices:get', 'notices:summary-queue', 'notices:list', 'notices:detail',
    'mail:accounts', 'mail:drafts', 'mail:overview', 'mail:messages', 'mail:folders',
    'weather:forecast', 'library:crowding', 'campus-card:balance', 'timetable:get',
    'plugins:get', 'plugins:has-readme', 'plugins:readme'
])
const storageReads = new Set(['plugins:storage-get', 'plugins:storage-keys', 'plugins:secret-get', 'plugins:secret-keys'])
const storageWrites = new Set(['plugins:storage-set', 'plugins:storage-delete', 'plugins:storage-clear',
    'plugins:secret-set', 'plugins:secret-delete', 'plugins:secret-clear'])
const widgetReads = new Set(['list', 'getState', 'getWorkArea'])
const widgetWrites = new Set(['open', 'show', 'hide', 'close', 'setLocked', 'setBounds', 'setAlwaysOnTop', 'setDragRegions', 'setIgnoreMouseEvents', 'navigate'])
const llmActions = new Set(['status', 'cancel', 'complete', 'stream'])
const accessActions = new Set(['auth.status', 'browser.open', 'browser.capture', 'browser.close', 'net.fetch', 'net.abort'])

export function asRecord(input: unknown): Record<string, unknown> | undefined {
    return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined
}

const ownedChannels = new Set(['plugins:native-helper', 'plugins:helper-llm', 'plugins:widgets', 'plugins:llm-generate', 'plugins:access'])
const llmDraftChannels = new Set(['llm:save', 'llm:test', 'llm:models'])
const taskChannels = new Set(['plugins:tasks.list', 'plugins:tasks.get', 'plugins:tasks.cancel', 'plugins:tasks.start'])

function authorizeService(manifest: PluginManifest, locked: boolean, channel: string, input: unknown): boolean {
    if (llmDraftChannels.has(channel) && input !== null && typeof input === 'object' &&
        ('profileId' in input || 'profileName' in input)) return false
    if (channel === 'plugins:get' && input === true) return false
    const permission = permissions.get(channel)
    return permission !== undefined && manifest.permissions.includes(permission) && (!locked || readChannels.has(channel))
}

function authorizeOwnedAction(manifest: PluginManifest, locked: boolean, channel: string, action: string): boolean {
    if (channel === 'plugins:helper-llm') {
        return !locked && !!manifest.nativeHelper && manifest.permissions.includes('llm') &&
            manifest.permissions.includes('widgets') && ['status', 'activate', 'restore'].includes(action)
    }
    if (channel === 'plugins:native-helper') {
        return !locked && manifest.permissions.includes('widgets') && (action === 'status' || action === 'wake')
    }
    if (channel === 'plugins:widgets') {
        return manifest.permissions.includes('widgets') &&
            (widgetReads.has(action) || !locked && widgetWrites.has(action))
    }
    if (channel === 'plugins:llm-generate') {
        return manifest.permissions.includes('llmGenerate') && llmActions.has(action) &&
            (!locked || action === 'status' || action === 'cancel')
    }
    if (channel === 'plugins:access') {
        return accessActions.has(action) &&
            (!locked || action === 'net.abort' || action === 'browser.close' || action === 'auth.status')
    }
    return false
}

export function authorizeWidgetChannel(manifest: PluginManifest, locked: boolean, channel: string, input: unknown): boolean {
    if (channel === 'plugins:widget-context') return true
    const value = asRecord(input)
    const owned = value?.pluginId === manifest.id
    const action = value?.action
    if (storageReads.has(channel) || storageWrites.has(channel)) {
        return value?.id === manifest.id && (!locked || storageReads.has(channel))
    }
    if (taskChannels.has(channel)) {
        return manifest.permissions.includes('tasks') && (channel === 'plugins:tasks.list' ? input === manifest.id : owned) &&
            (!locked || channel !== 'plugins:tasks.start')
    }
    if (ownedChannels.has(channel)) {
        if (!owned || typeof action !== 'string') return false
        if (channel === 'plugins:native-helper' && Object.keys(value).length !== 2) return false
        return authorizeOwnedAction(manifest, locked, channel, action)
    }
    return authorizeService(manifest, locked, channel, input)
}
