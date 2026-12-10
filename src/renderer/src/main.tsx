import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import type {OpenPluginManagerEvent} from '../../shared/plugins'
import App from './App'
import {ApplicationFrame} from './plugins/ApplicationFrame'
import {PluginFrame} from './plugins/PluginFrame'
import {PluginReadmes} from './plugins/PluginReadme'
import {emptyPluginState, PluginRuntime} from './plugins/runtime'
import './styles/base.css'
import {initializeTheme} from './theme'
import {DesktopCalendar} from './DesktopCalendar'

type ManagerRequest = OpenPluginManagerEvent & { seq: number }

function Root({runtime, managerRequest, returnToApp, startupError}: {
    runtime: PluginRuntime
    managerRequest: ManagerRequest | null
    returnToApp: () => void
    startupError?: string
}) {
    const application = runtime.application
    const hostManager = !!managerRequest && (managerRequest.host || !application?.manifest.permissions.includes('plugins'))

    return <PluginReadmes initialIds={runtime.state.installedReadmes ?? []}>
        {[...runtime.providers].map(([id, provider]) => <PluginFrame key={id} runtime={runtime}
                                                                     spec={provider.frame}/>)}
        {!application || hostManager
            ? <App runtime={runtime} openPlugins={!!managerRequest}
                   pluginTab={managerRequest?.tab ?? 'local'}
                   managerRequest={managerRequest} pluginStartupError={startupError}
                   onReturnToApplication={application && hostManager ? returnToApp : undefined}/>
            : <ApplicationFrame runtime={runtime} spec={application}
                                state={managerRequest ? {
                                    openPlugins: true,
                                    pluginTab: managerRequest.tab,
                                    managerSequence: managerRequest.seq
                                } : undefined}
                                managerRequest={managerRequest}
                                fallback={error => <App runtime={runtime} openPlugins
                                                        pluginTab={managerRequest?.tab ?? 'local'}
                                                        managerRequest={managerRequest} pluginStartupError={error}/>}/>}
    </PluginReadmes>
}

async function start() {
    if (window.desktopCalendar?.widget) {
        document.documentElement.classList.add('desktop-calendar-root')
        createRoot(document.getElementById('root')!).render(<StrictMode><DesktopCalendar/></StrictMode>)
        return
    }
    const api = window.fdunavServices?.plugins
    let managerRequest: ManagerRequest | null = null
    let render: (() => void) | undefined
    api?.onOpenManager(options => {
        managerRequest = {...options, seq: (managerRequest?.seq ?? 0) + 1}
        render?.()
    })
    const result = await api?.get(true).catch((error: unknown) => ({
        ok: false as const, error: error instanceof Error ? error.message : '无法读取插件目录。'
    }))
    const runtime = new PluginRuntime(result?.ok ? result.data : emptyPluginState)
    runtime.installServices()
    await initializeTheme()
    if (runtime.state.openManager) managerRequest ??= {...runtime.state.openManager, seq: 0}
    if (runtime.state.safeMode || result?.ok === false) managerRequest ??= {tab: 'local', host: true, seq: 0}

    const root = createRoot(document.getElementById('root')!)
    const returnToApp = () => {
        managerRequest = null
        render?.()
    }
    render = () => {
        root.render(<StrictMode>
            <Root runtime={runtime} managerRequest={managerRequest} returnToApp={returnToApp}
                  startupError={result?.ok === false ? result.error : undefined}/>
        </StrictMode>)
    }
    render()
}

void start()
