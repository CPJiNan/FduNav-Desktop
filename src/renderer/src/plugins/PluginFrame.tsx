import {type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {PluginConnection} from '../../../plugin-sdk/connection'
import {legacyHandshake, type LegacyHandshake, legacyPage} from '../../../plugin-sdk/legacy-api'
import type {PluginHandshake} from '../../../plugin-sdk'
import {portTransport} from '../../../plugin-sdk/transport'
import {paths} from '../../../shared/icons'
import tokens from '../styles/tokens.css?raw'
import {readTheme} from '../theme'
import {validRoute} from '../../../shared/plugin-router'
import {validDragRegion} from '../../../shared/plugin-widgets'
import {
    isPluginSettingRoute,
    pluginApiVersion,
    type PluginDragRegion,
    pluginOrigin,
    type PluginPageLink,
    type PluginRoute,
    type PluginSettingRoute,
    type PluginViewState
} from '../../../shared/plugins'
import type {PluginFrameSpec, PluginRuntime} from './runtime'
import '../styles/plugins.css'

interface Props {
    runtime: PluginRuntime
    spec: PluginFrameSpec
    state?: PluginViewState
    onNavigate?: (route: PluginRoute, pluginId: string) => void | Promise<void>
    onOpenSettings?: (route: PluginSettingRoute, pluginId: string) => void | Promise<void>
    onShowOriginal?: () => void
    onError?: (message: string) => void
    fallback?: ReactNode | ((error: string) => ReactNode)
    pageActions?: PluginPageActions
    settingsActions?: PluginPageActions<PluginSettingRoute>
    pageNavigation?: PluginPageNavigation
}

export interface PluginPageActions<Route extends string = string> {
    open(route: Route, region: PluginDragRegion): void

    setRegion(region: PluginDragRegion): void

    close(): void
}

export interface PluginPageNavigation {
    subscribe(callback: (route: PluginRoute) => void): () => void

    publish(route: PluginRoute): void
}

export function pluginPageLinks(runtime: PluginRuntime): PluginPageLink[] {
    return [...runtime.pages].flatMap(([route, page]) => [{
        route: route as PluginPageLink['route'],
        pluginId: page.manifest.id,
        pluginName: page.manifest.name,
        title: page.title,
        icon: page.icon ?? 'puzzle'
    }])
}

const startupTimeout = 8_000
const frameState = (state: PluginViewState | undefined, spec: PluginFrameSpec, runtime: PluginRuntime): PluginViewState => ({
    widget: spec.surface.startsWith('widget.') ? state?.widget : undefined,
    setup: state?.setup,
    calendarView: state?.calendarView,
    notice: state?.notice,
    mail: state?.mail,
    pages: spec.surface === 'app' ? pluginPageLinks(runtime) : undefined,
    settings: spec.surface === 'app' ? [...runtime.views].flatMap(([route, {manifest}]) =>
        isPluginSettingRoute(route) ? [{route, pluginId: manifest.id, pluginName: manifest.name}] : []) : undefined,
    managerSequence: spec.surface === 'app' ? state?.managerSequence : undefined,
    openPlugins: spec.surface === 'app' ? state?.openPlugins : undefined,
    pluginTab: spec.surface === 'app' ? state?.pluginTab : undefined
})

function dragRegion(input: unknown): PluginDragRegion {
    if (!validDragRegion(input)) throw new Error('插件拖动区域无效。')
    return {x: input.x, y: input.y, width: input.width, height: input.height}
}

function dragRegions(input: unknown): PluginDragRegion[] {
    if (!Array.isArray(input) || input.length > 16) throw new Error('窗口拖动区无效。')
    return Array.from(input, dragRegion)
}

function visibleFrame(frame: HTMLIFrameElement | null) {
    if (!frame || document.visibilityState !== 'visible' || frame.closest('[hidden], [inert]') ||
        !frame.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) return false
    const rect = frame.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight
}

export function PluginFrame(props: Props) {
    const {runtime, spec, state, fallback} = props
    const frame = useRef<HTMLIFrameElement>(null)
    const peer = useRef<Pick<PluginConnection, 'signal' | 'close'> | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const latest = useRef(props)
    const [ready, setReady] = useState(false)
    const [error, setError] = useState('')
    const [regions, setRegions] = useState<PluginDragRegion[]>([])
    const {manifest, surface} = spec
    const windowAccess = surface === 'app' || surface === 'titlebar'
    const widgetSurface = surface.startsWith('widget.')

    useLayoutEffect(() => {
        latest.current = props
    })
    useEffect(() => {
        peer.current?.signal('host:view.changed', frameState(state, spec, runtime))
    }, [runtime, spec, state])

    const disconnect = useCallback(() => {
        const connection = peer.current
        peer.current = null
        connection?.close()
    }, [])

    const fail = useCallback((message: string) => {
        clearTimeout(timer.current)
        disconnect()
        latest.current.onError?.(message)
        setError(message)
    }, [disconnect])

    useLayoutEffect(() => {
        timer.current = setTimeout(() => {
            fail(`${spec.title} 未能启动。`);
        }, startupTimeout)
        return () => {
            clearTimeout(timer.current)
            disconnect()
        }
    }, [disconnect, fail, spec])

    function connect() {
        const child = frame.current?.contentWindow
        if (!child) return
        disconnect()
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
            fail(`${spec.title} 未能启动。`);
        }, startupTimeout)
        setReady(false)
        setRegions([])
        const {port1, port2} = new MessageChannel()
        const bridge = window.fdunav
        if (!bridge) return fail('桌面服务不可用。')
        const history = runtime.history(spec)
        const subscriptions: (() => void)[] = []
        const requests = new Set<() => void>()
        let mounted: PluginPageActions | PluginPageActions<PluginSettingRoute> | undefined
        const invoke = async (method: string, args: unknown[]) => {
            const [action, input, extra] = args
            const props = latest.current
            const ok = (data?: unknown) => ({ok: true, data})
            if (method === 'navigate') {
                if (widgetSurface) return bridge.request({
                    pluginId: manifest.id,
                    method: 'widget',
                    args: ['navigate', {route: action}]
                })
                if (!validRoute(action)) throw new Error('导航地址无效。')
                if (isPluginSettingRoute(action) && props.onOpenSettings) return ok(props.onOpenSettings(action, manifest.id))
                if (props.onNavigate) return ok(await props.onNavigate(action, manifest.id))
                if (props.pageNavigation) return ok(props.pageNavigation.publish(action))
            }
            if (method === 'dialog' && action === 'save' && extra !== undefined && !visibleFrame(frame.current)) {
                throw new Error('当前插件页面无法保存文件。')
            }
            if (method !== 'ui') {
                const forward = (method: string, args: unknown[]) => bridge.request({
                    pluginId: manifest.id,
                    method,
                    args
                })
                const token = args[3]
                const requestId = (input as { requestId?: string })?.requestId
                let cancel: (() => void) | undefined
                if (method === 'call' && typeof token === 'string') cancel = () => void forward('cancel', [token])
                if (method === 'model' && requestId) cancel = () => void forward('model', ['cancel', requestId])
                if (method === 'session' && action === 'net.fetch' && requestId) {
                    cancel = () => void forward('session', ['net.abort', requestId])
                }
                if (cancel) requests.add(cancel)
                try {
                    return await forward(method, args)
                } finally {
                    if (cancel) requests.delete(cancel)
                }
            }
            if (action === 'route' && typeof input === 'string') {
                return ok(history.navigate(input, typeof extra === 'string' ? extra : undefined))
            }
            if (action === 'original' && props.onShowOriginal) return ok(props.onShowOriginal())
            if (action === 'mount' && typeof input === 'string') {
                if (isPluginSettingRoute(input) && props.settingsActions) {
                    props.settingsActions.open(input, dragRegion(extra))
                    mounted = props.settingsActions
                } else if (props.pageActions) {
                    props.pageActions.open(input.startsWith('plugin.') ? runtime.resolve(input) : input, dragRegion(extra))
                    mounted = props.pageActions
                } else throw new Error('当前视图无法挂载页面。')
                return ok()
            }
            if (action === 'region' && mounted) return ok(mounted.setRegion(dragRegion(input)))
            if (action === 'unmount' && mounted) {
                mounted.close()
                mounted = undefined
                return ok()
            }
            if (action === 'drag' && (windowAccess || widgetSurface)) {
                if (widgetSurface && props.state?.widget?.locked) throw new Error('桌面组件已锁定。')
                return ok(setRegions(dragRegions(input)))
            }
            if (windowAccess && (action === 'minimize' || action === 'toggleMaximize' || action === 'close' || action === 'isMaximized')) {
                return ok(await bridge.window[action]())
            }
            throw new Error('当前视图不支持此操作。')
        }
        const onReady = () => {
            clearTimeout(timer.current)
            const navigation = latest.current.pageNavigation
            if (navigation) subscriptions.push(navigation.subscribe(route => connection.signal('host:router.open', route)))
            setReady(true)
        }
        const onClose = () => {
            for (const unsubscribe of subscriptions) unsubscribe()
            for (const cancel of requests) cancel()
            requests.clear()
            if (peer.current === connection) fail(spec.title + ' 的连接已关闭。')
        }
        const port = portTransport(port1)
        const connection = manifest.apiVersion === 1
            ? legacyPage(manifest, surface, port, invoke, onReady, onClose)
            : new PluginConnection(port, invoke, signal => {
                if (signal === 'ready') onReady()
            }, onClose)
        peer.current = connection
        subscriptions.push(bridge.listen(({target, topic, value}) => {
            if (!target || target === manifest.id) connection.signal(topic, value)
        }))
        subscriptions.push(history.subscribe(route => connection.signal('host:router.changed', route)))
        if (windowAccess) subscriptions.push(bridge.window.onMaximizedChanged(value => connection.signal('host:window.maximized', value)))
        const viewState = frameState(latest.current.state, spec, runtime)
        let handshake: PluginHandshake | LegacyHandshake
        if (manifest.apiVersion === 1) {
            handshake = legacyHandshake(manifest, surface, viewState, !!latest.current.onOpenSettings)
        } else {
            if (surface === 'operations') return fail('插件后台入口无效。')
            handshake = {
                type: 'fdunav:connect', apiVersion: pluginApiVersion, manifest, surface, tokens, icons: paths,
                theme: readTheme(), location: history.current, state: viewState
            }
        }
        child.postMessage(handshake, pluginOrigin(manifest.id), [port2])
    }

    if (error) {
        if (typeof fallback === 'function') return <>{fallback(error)}</>
        if (fallback) return <>{fallback}</>
        return <p className="plugin-error" role="alert">{error}</p>
    }

    const source = `${pluginOrigin(manifest.id)}/${spec.entry.split('/').map(encodeURIComponent).join('/')}`
    return <>
        <div
            className={`plugin-host plugin-host-${widgetSurface ? 'widget' : surface === 'app' || surface === 'titlebar' ? surface : 'view'}`}>
            {!ready && <p className="plugin-loading" role="status">正在加载 {spec.title}…</p>}
            <iframe ref={frame} referrerPolicy="no-referrer"
                    onLoad={connect} onError={() => {
                fail(`无法加载 ${spec.title}。`);
            }} src={source} title={spec.title}
                    className="plugin-frame" inert={!ready || !!state?.widget?.locked}/>
            {ready && !state?.widget?.locked && regions.map(({x, y, width, height}, index) => <div aria-hidden="true"
                                                                                                   className="plugin-drag-region"
                                                                                                   key={index}
                                                                                                   style={{
                                                                                                       left: x,
                                                                                                       top: y,
                                                                                                       width,
                                                                                                       height
                                                                                                   }}/>)}
        </div>
    </>
}
