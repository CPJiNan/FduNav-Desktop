import type {PluginManifest} from '../../../shared/plugins'

const legacyPrefixes: Record<string, string> = {
    'local.fdunav.treehole': 'fdunav:treehole:',
    'local.fdunav.course-planner': 'fdunav:course-planner:'
}

export function pluginStorage(manifest: PluginManifest, action: unknown, input: unknown) {
    const prefix = 'fdunav:plugin-data:' + manifest.id + ':'
    if (action === 'read') {
        const legacy = legacyPrefixes[manifest.id]
        const marker = 'fdunav:plugin-migrated:' + manifest.id
        if (legacy && !localStorage.getItem(marker)) {
            const entries = Object.entries(localStorage).filter(([key]) => key.startsWith(legacy))
            for (const [key, value] of entries) {
                if (localStorage.getItem(prefix + key) === null) localStorage.setItem(prefix + key, value)
            }
            localStorage.setItem(marker, '1')
        }
        return Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith(prefix))
            .map(([key,value]) => [key.slice(prefix.length),value]))
    }
    const value = input as {key?: unknown; value?: unknown} | null
    if (action !== 'write' || typeof value?.key !== 'string' || typeof value.value !== 'string') throw new Error('插件存储参数无效。')
    localStorage.setItem(prefix + value.key, value.value)
}
