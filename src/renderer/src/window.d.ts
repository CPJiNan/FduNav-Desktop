import type {LlmProfilesAPI} from '../../shared/llm'
import type {
    PluginAccessBridge,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    PluginUpdatesAPI,
    WindowControlsAPI
} from '../../shared/plugins'
import type {PluginWidgetBridge} from '../../shared/plugin-widgets'
import type {PluginLlmBridge} from '../../shared/plugin-llm'
import type {PluginNativeHelperBridge} from '../../shared/plugin-native-helper'
import type {AppUpdatesAPI} from '../../shared/app-info'

declare global {
    interface Window extends Partial<PluginServices> {
        llmProfiles?: LlmProfilesAPI
        pluginUpdates?: PluginUpdatesAPI
        appUpdates?: AppUpdatesAPI
        fdunavServices?: Partial<PluginServices>
        pluginAccess?: PluginAccessBridge
        pluginStorage?: PluginStorageBridge
        pluginSecrets?: PluginSecretsBridge
        windowControls?: WindowControlsAPI
        pluginWidgets?: PluginWidgetBridge
        pluginLlm?: PluginLlmBridge
        pluginNativeHelper?: PluginNativeHelperBridge
    }
}
