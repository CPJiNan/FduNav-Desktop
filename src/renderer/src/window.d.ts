import type {
    PluginManagerAPI,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    WindowControlsAPI
} from '../../shared/plugins'

declare global {
    interface Window extends Partial<PluginServices> {
        fdunavServices?: PluginServices
        plugins?: PluginManagerAPI
        pluginStorage?: PluginStorageBridge
        pluginSecrets?: PluginSecretsBridge
        windowControls?: WindowControlsAPI
    }
}
