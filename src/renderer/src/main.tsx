import {StrictMode} from 'react'
import {createRoot} from 'react-dom/client'
import App from './App'
import {ApplicationFrame} from './plugins/ApplicationFrame'
import {PluginFrame} from './plugins/PluginFrame'
import {PluginReadmes} from './plugins/PluginReadme'
import {emptyPluginState, PluginRuntime} from './plugins/runtime'
import './styles/base.css'
import {initializeTheme} from './theme'

async function start() {
    const result = await window.plugins?.get(true).catch(() => undefined)
    const runtime = new PluginRuntime(result?.ok ? result.data : emptyPluginState)
    runtime.installServices()
    await initializeTheme()
    const openPlugins = (result && !result.ok) || runtime.state.safeMode || window.location.hash.startsWith('#plugins')
    const pluginTab = window.location.hash === '#plugins/market' ? 'market' : 'local'
    if (window.location.hash.startsWith('#plugins')) {
        window.history.replaceState(null, '', window.location.href.split('#')[0])
    }

    createRoot(document.getElementById('root')!).render(<StrictMode>
        <PluginReadmes initialIds={runtime.state.installedReadmes ?? []}>
            {[...runtime.providers].map(([id, provider]) => <PluginFrame key={id} runtime={runtime}
                                                                         spec={provider.frame}/>)}
            {runtime.application ? <ApplicationFrame runtime={runtime} spec={runtime.application}
                                                     fallback={error => <App runtime={runtime} openPlugins
                                                                             pluginTab={pluginTab}
                                                                             pluginStartupError={error}/>}/> :
                <App runtime={runtime} openPlugins={openPlugins} pluginTab={pluginTab}/>}
        </PluginReadmes>
    </StrictMode>)
}

void start()
