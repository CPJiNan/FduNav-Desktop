import type {PluginManifest} from '../shared/plugins'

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

export function asRecord(input: unknown): Record<string, unknown> | undefined {
    return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined
}

export function authorizeWidgetChannel(manifest: PluginManifest, locked: boolean, channel: string, input: unknown): boolean {
    if (channel === 'plugins:widget-context') return true
    const value = asRecord(input)
    if (channel === 'plugins:request' || channel === 'plugins:widgets') {
        if (value?.pluginId !== manifest.id) return false
        if (!locked) return true
        if (channel === 'plugins:widgets') return ['list', 'getState', 'getWorkArea'].includes(String(value.action))
        const args = value.args
        return Array.isArray(args) && (value.method === 'host' && readChannels.has(args[0]) ||
            value.method === 'storage' && ['get', 'keys'].includes(args[1]))
    }
    return !locked || readChannels.has(channel)
}
