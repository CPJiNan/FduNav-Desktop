import type {
    PluginAccessBridge,
    PluginSecretsBridge,
    PluginServices,
    PluginStorageBridge,
    WindowControlsAPI
} from '../../shared/plugins'
import type {DesktopCalendarAPI} from '../../shared/desktop-calendar'

declare global {
    interface Window extends Partial<PluginServices> {
        fdunavServices?: PluginServices
        pluginAccess?: PluginAccessBridge
        pluginStorage?: PluginStorageBridge
        pluginSecrets?: PluginSecretsBridge
        windowControls?: WindowControlsAPI
        desktopCalendar?: DesktopCalendarAPI
    }
}
