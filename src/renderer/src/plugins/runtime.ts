import {PageHistory, splitPage} from '../../../shared/plugin-router'
import {
    type IconName,
    type PluginManifest,
    type PluginState,
    type PluginSurface,
    type PluginView
} from '../../../shared/plugins'

export interface PluginFrameSpec {
    manifest: PluginManifest
    surface: PluginSurface | 'operations'
    entry: string
    title: string
    icon?: IconName
}

export const emptyPluginState: PluginState = {installed: [], application: null, safeMode: false, issues: []}

export class PluginRuntime {
    readonly views = new Map<PluginView, PluginFrameSpec>()
    readonly pages = new Map<string, PluginFrameSpec>()
    readonly backgrounds: PluginFrameSpec[] = []
    readonly application?: PluginFrameSpec
    private readonly histories = new Map<string, PageHistory>()

    constructor(readonly state: PluginState) {
        if (state.safeMode) return
        for (const {manifest, enabled, error} of state.installed) {
            if (!enabled || error) continue
            if (manifest.apiVersion === 1 && manifest.operations) this.backgrounds.push({
                manifest, surface: 'operations', entry: manifest.operations.entry, title: manifest.name
            })
            for (const [id, entry] of Object.entries(manifest.views ?? {})) {
                const surface = id as PluginView
                const frame = {manifest, surface, entry, title: manifest.name}
                if (surface !== 'app') this.views.set(surface, frame)
                else if (manifest.id === state.application) this.application = frame
            }
            for (const page of manifest.pages ?? []) this.pages.set(`plugin.${manifest.id}/${page.id}`, {
                manifest, surface: `plugin.${page.id}`, entry: page.entry, title: page.title,
                icon: page.icon ?? 'puzzle'
            })
        }
    }

    history(spec: PluginFrameSpec) {
        const key = spec.manifest.id + '/' + spec.surface
        let history = this.histories.get(key)
        if (!history) {
            history = new PageHistory()
            this.histories.set(key, history)
        }
        return history
    }

    resolve(route: string) {
        const {page, path} = splitPage(route)
        const spec = this.pages.get(page)
        if (!spec) throw new Error('插件页面不存在。')
        if (path) this.history(spec).navigate('push', path)
        return page
    }

    reset() {
        for (const history of this.histories.values()) history.reset()
    }
}
