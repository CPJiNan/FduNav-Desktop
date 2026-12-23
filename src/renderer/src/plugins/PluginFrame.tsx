import {type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react'
import {PluginConnection} from '../../../plugin-sdk/connection'
import type {PluginHandshake} from '../../../plugin-sdk'
import {PluginLlmConnection} from './llm-connection'
import type {HelperLlmTarget, NativeHelperResult} from '../../../shared/plugin-native-helper'
import {validFileSaveRequest} from '../../../shared/plugin-access'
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
    const peer = useRef<PluginConnection | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const latest = useRef(props)
    const [ready, setReady] = useState(false)
    const [error, setError] = useState('')
    const [regions, setRegions] = useState<PluginDragRegion[]>([])
    const {manifest, surface} = spec
    const windowAccess = surface === 'app' || surface === 'titlebar'
    const background = surface === 'operations'
    const widgetSurface = surface.startsWith('widget.')

    useLayoutEffect(() => {
        latest.current = props
    })
    useEffect(() => {
        peer.current?.signal('state', frameState(state, spec, runtime))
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
        if (background) runtime.providerStatus(manifest.id, undefined, message)
        setError(message)
    }, [background, disconnect, manifest.id, runtime])

    useEffect(() => {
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
        const subscriptions = new Map<number, () => void>()
        let started = false
        let closed = false
        const helperLlm = !!manifest.nativeHelper && manifest.permissions.includes('llm') &&
            !!manifest.views?.['settings.llm'] && (surface === 'settings.llm' || widgetSurface)
        let saveId: string | undefined
        const claims = new Set<string>()
        const llm = manifest.permissions.includes('llmGenerate') && window.pluginLlm
            ? new PluginLlmConnection(window.pluginLlm, manifest.id) : undefined
        const release = (taskId: string) => {
            void runtime.tasks(manifest, 'finish', {taskId, error: '插件工作页已关闭。'}).catch(() => undefined)
        }

        async function access(name: unknown, input: unknown) {
            if (!window.pluginAccess || typeof name !== 'string') throw new Error('插件访问接口不可用')
            if (name === 'transfer.cancelSave') throw new Error('访问操作无效')
            if (name === 'transfer.save') {
                if (!started || closed || background || widgetSurface || runtime.state.safeMode ||
                    !visibleFrame(frame.current) || !manifest.accessPermissions?.includes('file-save')) {
                    throw new Error('当前插件页面无法保存文件。')
                }
                if (saveId) throw new Error('请先完成当前文件保存。')
                if (!validFileSaveRequest(input)) throw new Error('保存参数无效，文件须非空且不超过 32 MiB。')
                saveId = crypto.randomUUID()
                try {
                    const result = await window.pluginAccess.access(manifest.id, name, {
                        requestId: saveId, suggestedName: input.suggestedName,
                        content: {type: input.content.type, bytes: input.content.bytes}
                    })
                    if (!result.ok) throw new Error(result.error)
                    return result.data
                } finally {
                    saveId = undefined
                }
            }
            const result = await window.pluginAccess.access(manifest.id, name, input)
            if (!result.ok) throw new Error(result.error)
            return result.data
        }

        function cancelSave() {
            if (saveId && window.pluginAccess) {
                void window.pluginAccess.access(manifest.id, 'transfer.cancelSave', saveId).catch(() => {
                    console.error('取消插件文件保存失败。')
                })
            }
        }

        const connection = new PluginConnection(port1, async (request, args) => {
            const [name, input] = args
            switch (request) {
                case 'helperLlm': {
                    const bridge = window.pluginNativeHelper
                    const widget = latest.current.state?.widget
                    if (!helperLlm || !bridge || runtime.state.safeMode || !started || closed ||
                        (widgetSurface && (!widget?.open || !widget.visible || widget.locked)) ||
                        !visibleFrame(frame.current)) throw new Error('本机模型仅供前台设置界面使用。')
                    if (name === 'activate' && args.length === 2) {
                        return bridge.llm(manifest.id, name, input as HelperLlmTarget)
                    }
                    if ((name === 'restore' || name === 'status') && args.length === 1) return bridge.llm(manifest.id, name)
                    throw new Error('本机模型请求无效。')
                }
                case 'nativeHelper': {
                    const bridge = window.pluginNativeHelper
                    const widget = latest.current.state?.widget
                    const denied = (error: string): NativeHelperResult => ({ok: false, code: 'denied', error})
                    if (args.length !== 1 || (name !== 'status' && name !== 'wake')) return denied('助手请求无效。')
                    if (!bridge || background || runtime.state.safeMode || !started || closed ||
                        (widgetSurface && (!widget?.open || !widget.visible || widget.locked)) || !visibleFrame(frame.current)) {
                        return denied('当前插件界面无法使用本机助手。')
                    }
                    if (name === 'wake' && (!document.hasFocus() || document.activeElement !== frame.current ||
                        !navigator.userActivation.isActive)) return denied('请在当前插件界面点击唤醒助手。')
                    return bridge.invoke(manifest.id, name)
                }
                case 'settings': {
                    const {onOpenSettings, onShowOriginal, settingsActions, state} = latest.current
                    if (background || !onOpenSettings || !frame.current || frame.current.closest('[hidden]') ||
                        (widgetSurface && (!state?.widget?.visible || state.widget.locked))) {
                        throw new Error('当前插件界面无法使用设置。')
                    }
                    if (name === 'open' && args.length === 2 && isPluginSettingRoute(input)) {
                        return onOpenSettings(input, manifest.id)
                    }
                    if (name === 'showOriginal' && args.length === 1 && isPluginSettingRoute(surface) && onShowOriginal) {
                        onShowOriginal()
                        return
                    }
                    if (surface === 'app' && settingsActions) {
                        if (name === 'mount' && args.length === 2) {
                            const value = input as { route?: unknown; region?: unknown } | null
                            if (!isPluginSettingRoute(value?.route) || !runtime.views.has(value.route) ||
                                Object.keys(value).length !== 2) {
                                throw new Error('该设置没有可用的插件视图。')
                            }
                            settingsActions.open(value.route, dragRegion(value.region))
                            return
                        }
                        if (name === 'region' && args.length === 2) {
                            settingsActions.setRegion(dragRegion(input))
                            return
                        }
                        if (name === 'close' && args.length === 1) {
                            settingsActions.close()
                            return
                        }
                    }
                    throw new Error('设置请求无效或当前界面不支持此操作。')
                }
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
                    if (!llm) throw new Error('插件缺少模型生成权限。')
                    return llm.invoke(name, input)
                }
                case 'access': {
                    return access(name, input)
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
                    const publish = (...args: unknown[]) => {
                        connection.signal('subscription', {id: input, args});
                    }
                    let unsubscribe: () => void
                    if (name === 'page.navigate' && surface === 'app') {
                        const navigation = latest.current.pageNavigation
                        if (!navigation) throw new Error('当前插件界面无法接收页面导航。')
                        unsubscribe = navigation.subscribe(publish as (route: PluginRoute) => void)
                    } else if (name === 'window.maximized' && windowAccess && window.windowControls) {
                        unsubscribe = window.windowControls.onMaximizedChanged(publish)
                    } else if (name === 'widgets.changed' && manifest.permissions.includes('widgets') && window.pluginWidgets) {
                        unsubscribe = window.pluginWidgets.onChanged(value => {
                            if (value.pluginId === manifest.id) publish(value)
                        })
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
                    if (name === 'region') {
                        actions.setRegion(dragRegion(input));
                        return;
                    }
                    if (name === 'close') {
                        actions.close();
                        return;
                    }
                    break
                }
                case 'window': {
                    const controls = window.windowControls
                    if (!windowAccess || !controls) throw new Error('窗口控制仅用于整窗界面或标题栏。')
                    switch (name) {
                        case 'minimize':
                            controls.minimize()
                            return
                        case 'toggleMaximize':
                            controls.toggleMaximize()
                            return
                        case 'close':
                            controls.close()
                            return
                        case 'isMaximized':
                            return controls.isMaximized()
                        case 'setDragRegions':
                            setRegions(dragRegions(input))
                            return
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
            cancelSave()
            llm?.close()
            for (const id of claims) release(id)
            claims.clear()
            for (const unsubscribe of subscriptions.values()) unsubscribe()
            subscriptions.clear()
            if (peer.current === connection) fail(`${spec.title} 的连接已关闭。`)
        })
        llm?.subscribe(delta => {
            connection.signal('llm-delta', delta)
        })
        peer.current = connection
        const handshake: PluginHandshake = {
            type: 'fdunav:connect', apiVersion: pluginApiVersion, pluginId: manifest.id, surface,
            state: frameState(latest.current.state, spec, runtime)
        }
        if (!background) {
            handshake.capabilities = {}
            if (latest.current.onOpenSettings) handshake.capabilities.settings = true
            if (window.pluginNativeHelper && !runtime.state.safeMode) {
                handshake.capabilities.nativeHelper = true
                if (manifest.nativeHelper) handshake.capabilities.nativeHelperPackage = true
                if (helperLlm) handshake.capabilities.helperLlm = true
            }
        }
        child.postMessage(handshake, pluginOrigin(manifest.id), [port2])
    }

    if (error) {
        if (typeof fallback === 'function') return <>{fallback(error)}</>
        if (fallback) return <>{fallback}</>
        if (background) return null
        return <p className="plugin-error" role="alert">{error}</p>
    }

    const source = `${pluginOrigin(manifest.id)}/${spec.entry.split('/').map(encodeURIComponent).join('/')}`
    return <>
        <div
            className={`plugin-host plugin-host-${widgetSurface ? 'widget' : surface === 'app' || surface === 'titlebar' || background ? surface : 'view'}`}>
            {!ready && !background && <p className="plugin-loading" role="status">正在加载 {spec.title}…</p>}
            <iframe ref={frame} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"
                    onLoad={connect} onError={() => {
                fail(`无法加载 ${spec.title}。`);
            }} src={source} title={spec.title}
                    className="plugin-frame" inert={!ready || background || !!state?.widget?.locked}/>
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
