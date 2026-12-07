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

type ManagerRequest = OpenPluginManagerEvent & { seq: number }

function Root({runtime, managerRequest}: { runtime: PluginRuntime; managerRequest: ManagerRequest | null }) {
    const appSupportsPlugins = !!runtime.application?.manifest.permissions.includes('plugins')
    const useHostApp = !runtime.application || !!managerRequest?.host || (!!managerRequest && !appSupportsPlugins)

    return <PluginReadmes initialIds={runtime.state.installedReadmes ?? []}>
        {[...runtime.providers].map(([id, provider]) => <PluginFrame key={id} runtime={runtime}
                                                                     spec={provider.frame}/>)}
        {useHostApp
            ? <App runtime={runtime} openPlugins={!!managerRequest}
                   pluginTab={managerRequest?.tab ?? 'local'}
                   managerRequest={managerRequest}/>
            : <ApplicationFrame runtime={runtime} spec={runtime.application!}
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
    const api = window.fdunavServices?.plugins
    let managerRequest: ManagerRequest | null = null
    let render: (() => void) | undefined
    api?.onOpenManager(options => {
        managerRequest = {...options, seq: (managerRequest?.seq ?? 0) + 1}
        render?.()
    })
    const result = await api?.get(true).catch(() => undefined)
    const runtime = new PluginRuntime(result?.ok ? result.data : emptyPluginState)
    runtime.installServices()
    await initializeTheme()
    if (runtime.state.openManager) managerRequest ??= {...runtime.state.openManager, seq: 0}
    if (runtime.state.safeMode || result?.ok === false) managerRequest ??= {tab: 'local', host: true, seq: 0}

    const root = createRoot(document.getElementById('root')!)
    render = () => root.render(<StrictMode><Root runtime={runtime} managerRequest={managerRequest}/></StrictMode>)
    render()
}

void start()
