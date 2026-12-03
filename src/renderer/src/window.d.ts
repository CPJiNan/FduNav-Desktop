import type {PluginManagerAPI, PluginServices, PluginStorageBridge, WindowControlsAPI} from '../../shared/plugins'

declare global {
    interface Window extends Partial<PluginServices> {
        fdunavServices?: PluginServices
        plugins?: PluginManagerAPI
        pluginStorage?: PluginStorageBridge
        windowControls?: WindowControlsAPI
    }
}
