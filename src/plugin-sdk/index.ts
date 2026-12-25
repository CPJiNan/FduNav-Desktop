import {PluginConnection} from './connection'
import {createContext, Events} from './context'
import {portTransport} from './transport'
import {
    pluginApiVersion,
    type PluginDragRegion,
    type PluginManifest,
    type PluginRoute,
    pluginScheme,
    type PluginSurface,
    type PluginViewState
} from '../shared/plugins'
import type {Location} from '../shared/plugin-router'
import type {Result, Theme} from '../shared/accounts'

export type {HostEvents} from './context'
export type {OverrideName, OverrideInput, OverrideReturn} from '../shared/host'
export type {Activate, BackendContext, Override, TaskHandler} from './backend'
export type {Result, Theme} from '../shared/accounts'
export type {
    PluginManifest, PluginServices, PluginViewState, PluginRoute, PluginSurface, IconName,
    PluginDragRegion, PluginPageLink, PluginSettingLink
} from '../shared/plugins'
export type {Location} from '../shared/plugin-router'
export type {WidgetState, WidgetBounds, PluginWidget} from '../shared/plugin-widgets'
export type {TaskProgress, TaskSnapshot} from '../shared/plugin-tasks'
export type {PluginLlmMessage, PluginLlmRequest} from '../shared/plugin-llm'
export type {
    BrowserOptions, CaptureOptions, CaptureResult, ExternalRequest, SessionResponse
} from '../shared/plugin-access'
export {pluginApiVersion} from '../shared/plugins'

export interface PluginHandshake {
    type: 'fdunav:connect'
    apiVersion: typeof pluginApiVersion
    manifest: PluginManifest
    surface: PluginSurface
    state: PluginViewState
    theme: Theme
    tokens: string
    icons: typeof import('../shared/icons').paths
    location: Location
}

function createPage(handshake: PluginHandshake, port: MessagePort) {
    const events = new Events()
    let {state, location, theme} = handshake
    const connection = new PluginConnection(portTransport(port), () => {
        throw new Error('页面不提供后台服务。')
    }, (topic, value) => {
        if (topic === 'host:view.changed') state = value as PluginViewState
        if (topic === 'host:router.changed') location = value as Location
        if (topic === 'host:theme.changed') {
            theme = value as Theme
            document.documentElement.dataset.theme = theme
        }
        events.receive(topic, value)
    }, () => events.clear())
    const ctx = createContext(handshake.manifest, connection, events)
    const style = document.createElement('style')
    style.textContent = handshake.tokens
    document.head.prepend(style)
    document.documentElement.dataset.theme = theme
    window.addEventListener('pagehide', () => connection.close(), {once: true})
    const local = async <T>(action: string, ...args: unknown[]): Promise<Result<T>> => {
        try {
            return await connection.request('ui', [action, ...args]) as Result<T>
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '页面调用失败。'}
        }
    }
    const navigate = async (action: string, path?: string) => {
        const result = await local<Location>('route', action, path)
        if (result.ok) location = result.data
        return result
    }
    connection.signal('ready')
    return {
        ...ctx,
        ui: {
            surface: handshake.surface,
            get state() {
                return state
            },
            get theme() {
                return theme
            },
            tokens: handshake.tokens,
            icons: handshake.icons,
            mount: (route: PluginRoute, region: PluginDragRegion) => local<void>('mount', route, region),
            setRegion: (region: PluginDragRegion) => local<void>('region', region),
            unmount: () => local<void>('unmount'),
            showOriginal: () => local<void>('original')
        },
        router: {
            ...ctx.router,
            get current() {
                return location
            },
            push: (path: string) => navigate('push', path),
            replace: (path: string) => navigate('replace', path),
            back: () => navigate('back'),
            forward: () => navigate('forward')
        },
        window: {
            ...ctx.window,
            minimize: () => local<void>('minimize'),
            toggleMaximize: () => local<void>('toggleMaximize'),
            isMaximized: () => local<boolean>('isMaximized'),
            close: () => local<void>('close'),
            setDragRegions: (regions: PluginDragRegion[]) => local<void>('drag', regions)
        }
    }
}

export type PageContext = ReturnType<typeof createPage>

export function connect(): Promise<PageContext> {
    return new Promise(resolve => {
        const receive = (event: MessageEvent<PluginHandshake>) => {
            const data = event.data
            if (window.parent === window || event.source !== window.parent || data?.type !== 'fdunav:connect' ||
                data.apiVersion !== pluginApiVersion || window.location.protocol !== pluginScheme + ':' ||
                window.location.hostname !== data.manifest?.id || !event.ports[0]) return
            window.removeEventListener('message', receive)
            resolve(createPage(data, event.ports[0]))
        }
        window.addEventListener('message', receive)
    })
}
