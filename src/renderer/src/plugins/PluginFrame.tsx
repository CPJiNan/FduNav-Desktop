import {type ReactNode, useEffect, useRef, useState} from 'react'
import {PluginConnection} from '../../../plugin-sdk/connection'
import type {PluginHandshake} from '../../../plugin-sdk'
import {
    pluginApiVersion,
    type PluginDragRegion,
    pluginOrigin,
    type PluginPageLink,
    type PluginRoute,
    type PluginViewState
} from '../../../shared/plugins'
import type {PluginFrameSpec, PluginRuntime} from './runtime'
import '../styles/plugins.css'

interface Props {
    runtime: PluginRuntime
    spec: PluginFrameSpec
    state?: PluginViewState
    onNavigate?: (route: PluginRoute, pluginId: string) => void
    onError?: (message: string) => void
    fallback?: ReactNode | ((error: string) => ReactNode)
    keepFallback?: boolean
    pageActions?: PluginPageActions
    pageNavigation?: PluginPageNavigation
}

export interface PluginPageActions {
    open(route: string, region: PluginDragRegion): void

    setRegion(region: PluginDragRegion): void

    close(): void
}

export interface PluginPageNavigation {
    subscribe(callback: (route: PluginRoute) => void): () => void

    publish(route: PluginRoute): void
}

export function pluginPageLinks(runtime: PluginRuntime, pluginId: string): PluginPageLink[] {
    return [...runtime.pages].flatMap(([route, page]) => page.manifest.id === pluginId ? [] : [{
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
    notice: spec.manifest.permissions.includes('notices') ? state?.notice : undefined,
    mail: spec.manifest.permissions.includes('mail') ? state?.mail : undefined,
    pages: spec.surface === 'app' ? pluginPageLinks(runtime, spec.manifest.id) : undefined,
    managerSequence: spec.surface === 'app' ? state?.managerSequence : undefined,
    openPlugins: spec.surface === 'app' ? state?.openPlugins : undefined,
    pluginTab: spec.surface === 'app' ? state?.pluginTab : undefined
})

function dragRegion(input: unknown): PluginDragRegion {
    const fields = ['x', 'y', 'width', 'height'] as const
    const region = input as Record<(typeof fields)[number], unknown> | null
    if (!region || typeof region !== 'object' || fields.some(key => typeof region[key] !== 'number' ||
        !Number.isFinite(region[key]) || region[key] < 0 || region[key] > 20_000)) throw new Error('窗口拖动区无效。')
    return {
        x: region.x as number,
        y: region.y as number,
        width: region.width as number,
        height: region.height as number
    }
}

function dragRegions(input: unknown): PluginDragRegion[] {
    if (!Array.isArray(input) || input.length > 16) throw new Error('窗口拖动区无效。')
    return input.map(dragRegion)
}

export function PluginFrame({
                                runtime,
                                spec,
                                state,
                                onNavigate,
                                onError,
                                fallback,
                                keepFallback,
                                pageActions,
                                pageNavigation
                            }: Props) {
    const frame = useRef<HTMLIFrameElement>(null)
    const peer = useRef<PluginConnection | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const latest = useRef({state, onNavigate, onError, pageActions, pageNavigation})
    const [ready, setReady] = useState(false)
    const [error, setError] = useState('')
    const [regions, setRegions] = useState<PluginDragRegion[]>([])
    const {manifest, surface} = spec
    const windowAccess = surface === 'app' || surface === 'titlebar'
    const background = surface === 'operations'
    const widgetSurface = surface.startsWith('widget.')

    useEffect(() => {
        latest.current = {state, onNavigate, onError, pageActions, pageNavigation}
        peer.current?.signal('state', frameState(state, spec, runtime))
    }, [onError, onNavigate, pageActions, pageNavigation, runtime, spec, state])

    function disconnect() {
        const connection = peer.current
        peer.current = null
        connection?.close()
    }

    function fail(message: string) {
        clearTimeout(timer.current)
        disconnect()
        latest.current.onError?.(message)
        if (background) runtime.providerStatus(manifest.id, undefined, message)
        setError(message)
    }

    useEffect(() => {
        timer.current = setTimeout(() => fail(`${spec.title} 未能启动。`), startupTimeout)
        return () => {
            clearTimeout(timer.current)
            disconnect()
        }
    }, [spec, runtime])

    function connect() {
        const child = frame.current?.contentWindow
        if (!child) return
        disconnect()
        clearTimeout(timer.current)
        timer.current = setTimeout(() => fail(`${spec.title} 未能启动。`), startupTimeout)
        setReady(false)
        setRegions([])
        const {port1, port2} = new MessageChannel()
        const subscriptions = new Map<number, () => void>()
        let started = false
        let closed = false
        const claims = new Set<string>()
        const llmRequests = new Set<string>()
        const unsubscribeLlm = window.pluginLlm?.onDelta(delta => {
            if (delta.pluginId === manifest.id && llmRequests.has(delta.requestId)) connection.signal('llm-delta', delta)
        })
        const release = (taskId: string) => {
            void runtime.tasks(manifest, 'finish', {taskId, error: '插件工作页已关闭。'}).catch(() => undefined)
        }
        const connection = new PluginConnection(port1, async (request, [name, input]) => {
            switch (request) {
                case 'call':
                    return runtime.call(manifest, name, input)
                case 'widgets': {
                    const bridge = window.pluginWidgets
                    if (!bridge || !manifest.permissions.includes('widgets') || typeof name !== 'string') throw new Error('插件缺少桌面组件权限。')
                    if (name === 'setDragRegions' && !widgetSurface) throw new Error('当前界面不是桌面组件。')
                    const regions = name === 'setDragRegions' ? dragRegions(input) : undefined
                    const result = await bridge.invoke(manifest.id, name, input)
                    if (!result.ok) throw new Error(result.error)
                    if (regions) setRegions(regions)
                    return result.data
                }
                case 'llm': {
                    const bridge = window.pluginLlm
                    if (!bridge || !manifest.permissions.includes('llmGenerate') || typeof name !== 'string')
                        throw new Error('插件缺少模型生成权限。')
                    if (name === 'cancel' && (typeof input !== 'string' || !llmRequests.has(input))) return false
                    const requestId = (input as {requestId?: unknown} | null)?.requestId
                    const generating = name === 'complete' || name === 'stream'
                    if (generating) {
                        if (typeof requestId !== 'string' || llmRequests.has(requestId)) throw new Error('模型请求编号无效。')
                        llmRequests.add(requestId)
                    }
                    try {
                        const result = await bridge.invoke(manifest.id, name, input)
                        if (!result.ok) throw new Error(result.error)
                        return result.data
                    } finally {
                        if (generating && typeof requestId === 'string') llmRequests.delete(requestId)
                    }
                }
                case 'access': {
                    if (!window.pluginAccess || typeof name !== 'string') throw new Error('插件访问接口不可用')
                    const result = await window.pluginAccess.access(manifest.id, name, input)
                    if (!result.ok) throw new Error(result.error)
                    return result.data
                }
                case 'tasks': {
                    const workerAction = name === 'take' || name === 'progress' || name === 'finish'
                    const id = (input as { taskId?: string } | null)?.taskId
                    if (workerAction && !background) throw new Error('此操作仅限插件后台工作页。')
                    if ((name === 'progress' || name === 'finish') && (!id || !claims.has(id))) throw new Error('此任务未由当前工作页领取。')
                    const result = await runtime.tasks(manifest, name, input)
                    if (name === 'take' && result && 'taskId' in result) {
                        if (closed) release(result.taskId)
                        else claims.add(result.taskId)
                    }
                    if (name === 'finish' && id) claims.delete(id)
                    return result
                }
                case 'command':
                    return runtime.runCommand(manifest, name, input)
                case 'navigate': {
                    if (typeof name !== 'string' || !latest.current.onNavigate) throw new Error('当前插件界面无法使用应用导航。')
                    return latest.current.onNavigate(name as PluginRoute, manifest.id)
                }
                case 'subscribe': {
                    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input <= 0 ||
                        subscriptions.has(input) || subscriptions.size >= 32) throw new Error('插件订阅无效或过多。')
                    const publish = (...args: unknown[]) => connection.signal('subscription', {id: input, args})
                    let unsubscribe: () => void
                    if (name === 'page.navigate' && surface === 'app') {
                        const navigation = latest.current.pageNavigation
                        if (!navigation) throw new Error('当前插件界面无法接收页面导航。')
                        unsubscribe = navigation.subscribe(publish as (route: PluginRoute) => void)
                    } else if (name === 'window.maximized' && windowAccess && window.windowControls) {
                        unsubscribe = window.windowControls.onMaximizedChanged(publish)
                    } else if (name === 'widgets.changed' && manifest.permissions.includes('widgets') && window.pluginWidgets) {
                        unsubscribe = window.pluginWidgets.onChanged(value => {if (value.pluginId === manifest.id) publish(value)})
                    } else {
                        unsubscribe = runtime.subscribe(manifest, name, publish)
                    }
                    subscriptions.set(input, unsubscribe)
                    return
                }
                case 'unsubscribe': {
                    if (typeof name === 'number') {
                        subscriptions.get(name)?.()
                        subscriptions.delete(name)
                    }
                    return
                }
                case 'secrets': {
                    const secrets = window.pluginSecrets
                    if (!secrets) throw new Error('插件密钥存储不可用。')
                    if (name === 'get') {
                        if (typeof input !== 'string') throw new Error('插件密钥名无效。')
                        const result = await secrets.get(manifest.id, input)
                        if (!result.ok) throw new Error(result.error)
                        return result.data
                    }
                    if (name === 'set') {
                        const value = input as { key?: unknown; value?: unknown } | null
                        if (!value || typeof value.key !== 'string' || typeof value.value !== 'string') throw new Error('插件密钥参数无效。')
                        const result = await secrets.set(manifest.id, value.key, value.value)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'delete') {
                        if (typeof input !== 'string') throw new Error('插件密钥名无效。')
                        const result = await secrets.delete(manifest.id, input)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'clear') {
                        const result = await secrets.clear(manifest.id)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'keys') {
                        const result = await secrets.keys(manifest.id)
                        if (!result.ok) throw new Error(result.error)
                        return result.data
                    }
                    break
                }
                case 'storage': {
                    const storage = window.pluginStorage
                    if (!storage) throw new Error('插件存储不可用。')
                    if (name === 'get') {
                        if (typeof input !== 'string') throw new Error('插件存储键无效。')
                        const result = await storage.get(manifest.id, input)
                        if (!result.ok) throw new Error(result.error)
                        return result.data
                    }
                    if (name === 'set') {
                        const value = input as { key?: unknown; value?: unknown } | null
                        if (!value || typeof value.key !== 'string') throw new Error('插件存储参数无效。')
                        const result = await storage.set(manifest.id, value.key, value.value)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'delete') {
                        if (typeof input !== 'string') throw new Error('插件存储键无效。')
                        const result = await storage.delete(manifest.id, input)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'clear') {
                        const result = await storage.clear(manifest.id)
                        if (!result.ok) throw new Error(result.error)
                        return
                    }
                    if (name === 'keys') {
                        const result = await storage.keys(manifest.id)
                        if (!result.ok) throw new Error(result.error)
                        return result.data
                    }
                    break
                }
                case 'page': {
                    const actions = latest.current.pageActions
                    if (surface !== 'app' || !actions) throw new Error('插件页面仅可用于整窗界面。')
                    if (name === 'open') {
                        const value = input as { route?: unknown; region?: unknown } | null
                        if (!value || typeof value.route !== 'string' || !runtime.pages.has(value.route)) {
                            throw new Error('插件页面无效。')
                        }
                        actions.open(value.route, dragRegion(value.region))
                        return
                    }
                    if (name === 'region') return actions.setRegion(dragRegion(input))
                    if (name === 'close') return actions.close()
                    break
                }
                case 'window': {
                    const controls = window.windowControls
                    if (!windowAccess || !controls) throw new Error('窗口控制仅用于整窗界面或标题栏。')
                    switch (name) {
                        case 'minimize':
                            return controls.minimize()
                        case 'toggleMaximize':
                            return controls.toggleMaximize()
                        case 'close':
                            return controls.close()
                        case 'isMaximized':
                            return controls.isMaximized()
                        case 'setDragRegions':
                            return setRegions(dragRegions(input))
                        case 'openPluginManager': {
                            const result = await window.plugins?.openManager({host: true})
                            if (result && !result.ok) throw new Error(result.error)
                            return
                        }
                    }
                }
            }
            throw new Error('未知的插件请求。')
        }, signal => {
            if (signal !== 'ready' || started) return
            started = true
            clearTimeout(timer.current)
            if (background) runtime.providerStatus(manifest.id, connection)
            setReady(true)
        }, () => {
            closed = true
            unsubscribeLlm?.()
            for (const requestId of llmRequests) void window.pluginLlm?.invoke(manifest.id, 'cancel', requestId).catch(() => undefined)
            llmRequests.clear()
            for (const id of claims) release(id)
            claims.clear()
            for (const unsubscribe of subscriptions.values()) unsubscribe()
            subscriptions.clear()
            if (peer.current === connection) fail(`${spec.title} 的连接已关闭。`)
        })
        peer.current = connection
        const handshake: PluginHandshake = {
            type: 'fdunav:connect', apiVersion: pluginApiVersion, pluginId: manifest.id, surface,
            state: frameState(latest.current.state, spec, runtime)
        }
        child.postMessage(handshake, pluginOrigin(manifest.id), [port2])
    }

    const preserved = keepFallback && typeof fallback !== 'function' ? <div hidden={!error}>{fallback}</div> : null
    if (error) {
        if (preserved) return <>{preserved}</>
        if (typeof fallback === 'function') return <>{fallback(error)}</>
        if (fallback) return <>{fallback}</>
        if (background) return null
        return <p className="plugin-error" role="alert">{error}</p>
    }

    const source = `${pluginOrigin(manifest.id)}/${spec.entry.split('/').map(encodeURIComponent).join('/')}`
    return <>{preserved}
        <div
            className={`plugin-host plugin-host-${widgetSurface ? 'widget' : surface === 'app' || surface === 'titlebar' || background ? surface : 'view'}`}>
            {!ready && !background && <p className="plugin-loading" role="status">正在加载 {spec.title}…</p>}
            <iframe ref={frame} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
                    onLoad={connect} onError={() => fail(`无法加载 ${spec.title}。`)} src={source} title={spec.title}
                    className="plugin-frame" inert={!ready || background || !!state?.widget?.locked}/>
            {ready && !state?.widget?.locked && regions.map(({x, y, width, height}, index) => <div aria-hidden="true"
                                                                         className="plugin-drag-region"
                                                                         key={index}
                                                                         style={{left: x, top: y, width, height}}/>)}
        </div>
    </>
}
