import {isPluginSettingRoute, pluginBuiltinPages, type PluginRoute} from './plugins'

export function validRoute(value: unknown): value is PluginRoute {
    if (typeof value !== 'string' || value.length > 4096) return false
    if (value.startsWith('plugin.')) {
        try {
            const {path} = splitPage(value)
            if (path) normalize(path)
            return true
        } catch {
            return false
        }
    }
    return value === 'settings.plugins' || isPluginSettingRoute(value) || pluginBuiltinPages.some(id => value === 'page.' + id)
}

export interface Location {
    path: string
    search: string
    canGoBack: boolean
    canGoForward: boolean
}

function normalize(path: string) {
    if (typeof path !== 'string' || path.length > 4096 || !path.startsWith('/') || /^\/\//.test(path) ||
        /[\\#\u0000-\u001f]/.test(path)) throw new Error('插件路径无效。')
    const url = new URL(path, 'https://plugin.local')
    return {path: url.pathname, search: url.search}
}

export function splitPage(route: string) {
    const match = /^(plugin\.[a-z][a-z0-9.-]*\/[a-z][a-z0-9-]*)([/?].*)?$/.exec(route)
    if (!match) throw new Error('插件页面地址无效。')
    const suffix = match[2]
    return {page: match[1] as `plugin.${string}`, path: suffix?.startsWith('?') ? '/' + suffix : suffix}
}

export class PageHistory {
    private entries = [normalize('/')]
    private index = 0
    private listeners = new Set<(route: Location) => void>()

    get current(): Location {
        return {
            ...this.entries[this.index],
            canGoBack: this.index > 0,
            canGoForward: this.index < this.entries.length - 1
        }
    }

    subscribe(listener: (route: Location) => void) {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    reset() {
        this.entries = [normalize('/')]
        this.index = 0
        for (const listener of this.listeners) listener(this.current)
    }

    navigate(action: string, path?: string) {
        if (action === 'push' && path) {
            const next = normalize(path)
            const current = this.current
            if (current.path === next.path && current.search === next.search) return current
            this.entries.splice(++this.index, Infinity, next)
        } else if (action === 'replace' && path) this.entries[this.index] = normalize(path)
        else if (action === 'back') this.index = Math.max(0, this.index - 1)
        else if (action === 'forward') this.index = Math.min(this.entries.length - 1, this.index + 1)
        else throw new Error('路由操作无效。')
        for (const listener of this.listeners) listener(this.current)
        return this.current
    }
}
