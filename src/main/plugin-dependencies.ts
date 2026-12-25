import {satisfies} from 'semver'
import type {PluginManifest} from '../shared/plugins'

type Entry = { manifest: PluginManifest; enabled: boolean }

export function dependencyOrder(entries: Entry[], roots?: Set<string>) {
    const active = new Map(entries.filter(item => item.enabled).map(({manifest}) => [manifest.id, manifest]))
    const ordered = new Map<string, PluginManifest>()
    const path = new Set<string>()
    const views = new Map<string, string>()

    function visit(plugin: PluginManifest) {
        if (ordered.has(plugin.id)) return
        if (path.has(plugin.id)) throw new Error('插件循环依赖：' + [...path, plugin.id].join(' → '))
        path.add(plugin.id)
        for (const [id, range] of Object.entries(plugin.dependencies ?? {})) {
            const dependency = active.get(id)
            if (!dependency || !satisfies(dependency.version, range)) {
                throw new Error(`${plugin.name} 需要已启用的 ${id} ${range}，当前 ${dependency?.version ?? '未安装或未启用'}。`)
            }
            visit(dependency)
        }
        for (const view of Object.keys(plugin.views ?? {})) {
            if (view === 'app') continue
            if (views.has(view)) throw new Error(`${view} 已由 ${views.get(view)} 替换。`)
            views.set(view, plugin.name)
        }
        path.delete(plugin.id)
        ordered.set(plugin.id, plugin)
    }

    for (const plugin of active.values()) if (!roots || roots.has(plugin.id)) visit(plugin)
    return [...ordered.values()]
}
