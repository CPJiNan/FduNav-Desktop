import type {WebContents} from 'electron'
import {pluginScheme} from '../shared/plugins'
import {isPluginId} from './plugin-manifest'

function pluginId(url?: string): string | undefined {
    if (!url) return undefined
    try {
        const value = new URL(url)
        if (value.protocol === `${pluginScheme}:` && !value.username && !value.password && !value.port && isPluginId(value.hostname)) {
            return value.hostname
        }
    } catch {
        return undefined
    }
    return undefined
}

export function restrictPluginNavigation(contents: WebContents, owner?: string) {
    const allowed = (event: {
        isMainFrame: boolean;
        url: string;
        frame?: { url: string } | null;
        initiator?: { url: string } | null
    }) => {
        const frame = pluginId(event.frame?.url)
        const initiator = pluginId(event.initiator?.url)
        const source = owner ?? frame ?? initiator
        if (source === undefined) return true
        return !event.isMainFrame && pluginId(event.url) === source &&
            (frame === undefined || frame === source) && (initiator === undefined || initiator === source)
    }
    contents.on('will-frame-navigate', event => {
        if (!allowed(event)) event.preventDefault()
    })
    contents.on('will-redirect', event => {
        if (!allowed(event)) event.preventDefault()
    })
}
