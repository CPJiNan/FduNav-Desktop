import type {
    PluginAccessBridge,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    WindowControlsAPI
} from '../../shared/plugins'
import type {PluginWidgetBridge} from '../../shared/plugin-widgets'
import type {PluginLlmBridge} from '../../shared/plugin-llm'
import type {PluginNativeHelperBridge} from '../../shared/plugin-native-helper'

declare global {
    interface Window extends Partial<PluginServices> {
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
