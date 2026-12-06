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
        dailyReport?: import('../../shared/daily-report').DailyAPI
        plugins?: PluginManagerAPI
        pluginStorage?: PluginStorageBridge
        pluginSecrets?: PluginSecretsBridge
        windowControls?: WindowControlsAPI
    }
}
