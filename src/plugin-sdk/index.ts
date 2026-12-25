import {legacyClient, type LegacyHandshake} from './legacy-api'
import {PluginConnection} from './connection'
import {createContext, Events, pageControls} from './context'
import {portTransport} from './transport'
import {
    pluginApiVersion,
    type PluginManifestV2,
    pluginScheme,
    type PluginSurface,
    type PluginViewState
} from '../shared/plugins'
import type {Location} from '../shared/plugin-router'
import type {Theme} from '../shared/accounts'

export type {
    LegacyManifest,
    LegacyHandshake,
    PluginClient,
    PluginCapabilities,
    PluginOverrides,
    PluginWidgetsAPI,
    PluginLlmAPI,
    PluginTaskSnapshot,
    NativeHelperResult,
    PluginAccess,
    ServiceRequest,
    RemoteFile,
    FileContent,
    FileSaveRequest,
    FileSaveResult
} from './legacy-api'
export type {HostEvents} from './context'
export type {OverrideName, OverrideInput, OverrideReturn} from '../shared/host'
export type {Activate, BackendContext, Override, TaskHandler} from './backend'
export type {Result, Theme} from '../shared/accounts'
export type {
    PluginManifest, PluginManifestV2, PluginServices, PluginViewState, PluginRoute, PluginSurface, IconName,
    PluginDragRegion, PluginPageLink, PluginSettingLink, PluginSettingRoute
} from '../shared/plugins'
export type {Location} from '../shared/plugin-router'
export type {WidgetState, WidgetBounds, PluginWidget} from '../shared/plugin-widgets'
export type {TaskProgress, TaskSnapshot} from '../shared/plugin-tasks'
export type {PluginLlmMessage, PluginLlmRequest} from '../shared/plugin-llm'
export type {
    BrowserOptions, CaptureOptions, CaptureResult, ExternalRequest, SessionResponse,
    CaptureRule, CaptureMethod, CapturedResponse, IdentityProvider, MediaOpenOptions, MediaOpenResult
} from '../shared/plugin-access'
export {pluginApiVersion} from '../shared/plugins'

export interface PluginHandshake {
    type: 'fdunav:connect'
    apiVersion: typeof pluginApiVersion
    manifest: PluginManifestV2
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
    const controls = pageControls(connection)
    const navigate = async (action: string, path?: string) => {
        const result = await controls.route(action, path)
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
            ...controls.ui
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
            ...controls.window
        }
    }
}

export type PageContext = ReturnType<typeof createPage>

function handshake<T extends PluginHandshake | LegacyHandshake>(version: T['apiVersion']) {
    return new Promise<{ data: T; port: MessagePort }>(resolve => {
        const receive = (event: MessageEvent<T>) => {
            const data = event.data
            if (window.parent === window || event.source !== window.parent || data?.type !== 'fdunav:connect' ||
                data.apiVersion !== version || window.location.protocol !== pluginScheme + ':' ||
                window.location.hostname !== (data.apiVersion === 1 ? data.pluginId : data.manifest?.id) || !event.ports[0]) return
            window.removeEventListener('message', receive)
            resolve({data, port: event.ports[0]})
        }
        window.addEventListener('message', receive)
    })
}

export async function connect(): Promise<PageContext> {
    const {data, port} = await handshake<PluginHandshake>(pluginApiVersion)
    return createPage(data, port)
}

export async function connectPlugin(options?: Parameters<typeof legacyClient>[2]) {
    const {data, port} = await handshake<LegacyHandshake>(1)
    return legacyClient(data, portTransport(port), options)
}
