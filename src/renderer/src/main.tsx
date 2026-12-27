import {StrictMode, useLayoutEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {isPluginSettingRoute, type OpenPluginManagerEvent, type PluginRoute} from '../../shared/plugins'
import type {WidgetNavigateEvent} from '../../shared/plugin-widgets'
import {AppWithSetup} from './App'
import {useAppSetup} from './useAppSetup'
import {ApplicationFrame} from './plugins/ApplicationFrame'
import {PluginFrame} from './plugins/PluginFrame'
import {PluginReadmes} from './plugins/PluginReadme'
import {emptyPluginState, PluginRuntime} from './plugins/runtime'
import './styles/base.css'
import './touch'
import './styles/mobile.css'
import './styles/campus.css'
import './styles/responsive.css'
import './styles/desktop.css'
import './styles/toolbox.css'
import {installElementMotion} from './element-motion'
import {initializeTheme} from './theme'
import {WidgetFrame} from './plugins/WidgetFrame'

type ManagerRequest = OpenPluginManagerEvent & { seq: number }
type NavigateRequest = WidgetNavigateEvent & { seq: number }

function Root({runtime, managerRequest, navigateRequest, navigate, startupError}: {
    runtime: PluginRuntime
    managerRequest: ManagerRequest | null
    navigateRequest: NavigateRequest | null
    navigate: (route?: PluginRoute, pluginId?: string) => void
    startupError?: string
}) {
    const session = useAppSetup(runtime)
    const [appError, setAppError] = useState('')
    const application = appError ? undefined : runtime.application
    const hostManager = managerRequest && managerRequest.host
    const covered = !!application && (!!hostManager || isPluginSettingRoute(navigateRequest?.route))
    const theme = useRef<HTMLDivElement>(null)
    const previousFocus = useRef<HTMLElement | null>(null)

    useLayoutEffect(() => {
        const container = theme.current
        if (!container || covered === container.hidden) return
        if (covered) {
            const focused = document.activeElement
            previousFocus.current = focused instanceof HTMLElement && container.contains(focused) ? focused : null
        }
        container.inert = covered
        container.hidden = covered
        if (!covered) {
            const target = previousFocus.current?.isConnected ? previousFocus.current : container.querySelector('iframe')
            target?.focus({preventScroll: true})
            previousFocus.current = null
        }
    }, [covered])

    const host = <AppWithSetup runtime={runtime} session={session} openPlugins={!!managerRequest || !!appError}
                               pluginTab={managerRequest?.tab ?? 'local'} managerRequest={managerRequest}
                               navigateRequest={navigateRequest} pluginStartupError={appError || startupError}
                               onReturnToApplication={covered ? navigate : undefined}/>

    return <PluginReadmes initialIds={runtime.state.installedReadmes ?? []}>
        {!!runtime.backgrounds.length && <div hidden inert>
            {runtime.backgrounds.map(spec =>
                <PluginFrame key={spec.manifest.id + '/' + session.account?.username} runtime={runtime} spec={spec}/>)}
        </div>}
        {application ? <div ref={theme}>
            <ApplicationFrame key={session.account?.username} runtime={runtime} spec={application} session={session}
                              state={!covered && managerRequest ? {
                                  openPlugins: true, pluginTab: managerRequest.tab, managerSequence: managerRequest.seq
                              } : undefined}
                              managerRequest={covered ? null : managerRequest}
                              navigateRequest={covered ? null : navigateRequest}
                              onOpenSettings={navigate} onError={setAppError}/>
        </div> : host}
        {covered && <div className="plugin-host-settings">{host}</div>}
    </PluginReadmes>
}

async function start() {
    const container = document.getElementById('root')
    if (!container) throw new Error('缺少应用根节点。')
    const root = createRoot(container)
    installElementMotion()
    await initializeTheme()
    if (window.fdunav?.widgets?.widget) {
        document.documentElement.classList.add('plugin-widget-root')
        const result = await window.fdunav?.widgets.context()
        root.render(result.ok ? <StrictMode><WidgetFrame context={result.data}/></StrictMode>
            : <div className="plugin-widget-error" role="alert">{result.error}</div>)
        return
    }
    const api = window.fdunav?.host.plugins
    let managerRequest: ManagerRequest | null = null
    let navigateRequest: NavigateRequest | null = null
    let sequence = 0
    let render: (() => void) | undefined
    api?.onOpenManager(options => {
        navigateRequest = null
        managerRequest = {...options, seq: ++sequence}
        render?.()
    })

    function navigate(route?: PluginRoute, pluginId = '') {
        managerRequest = null
        navigateRequest = route ? {route, pluginId, seq: ++sequence} : null
        render?.()
    }

    api?.onNavigateMain(event => {
        navigate(event.route, event.pluginId)
    })
    const result = await window.fdunav?.startup().catch((error: unknown) => ({
        ok: false as const, error: error instanceof Error ? error.message : '无法读取插件目录。'
    }))
    const runtime = new PluginRuntime(result?.ok ? result.data : emptyPluginState)
    if (!sequence) {
        if (runtime.state.navigateMain) navigateRequest = {...runtime.state.navigateMain, seq: ++sequence}
        else if (runtime.state.openManager) managerRequest = {...runtime.state.openManager, seq: 0}
    }
    if (runtime.state.safeMode || result?.ok === false) managerRequest ??= {tab: 'local', host: true, seq: 0}

    render = () => {
        root.render(<StrictMode>
            <Root runtime={runtime} managerRequest={managerRequest} navigateRequest={navigateRequest}
                  navigate={navigate}
                  startupError={result?.ok === false ? result.error : undefined}/>
        </StrictMode>)
    }
    render()
}

void start().catch(error => {
    console.error('应用初始化失败', error)
    const root = document.getElementById('root')
    if (root) {
        root.setAttribute('role', 'alert')
        root.textContent = '应用初始化失败，请重启 FduNav。'
    }
})
