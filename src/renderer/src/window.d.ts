import type {
    PluginAccessBridge,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    WindowControlsAPI
} from '../../shared/plugins'

declare global {
    interface Window extends Partial<PluginServices> {
        fdunavServices?: PluginServices
        pluginAccess?: PluginAccessBridge
        pluginStorage?: PluginStorageBridge
        pluginSecrets?: PluginSecretsBridge
        windowControls?: WindowControlsAPI
    }
}
