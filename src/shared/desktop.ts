import type {Result} from './accounts'
import type {PluginServices, PluginState, WindowControlsAPI} from './plugins'
import type {PluginWidgetBridge} from './plugin-widgets'

export interface PluginMessage {
    target?: string
    topic: string
    value: unknown
}

export interface DesktopBridge {
    host: PluginServices
    window: WindowControlsAPI
    widgets: PluginWidgetBridge

    startup(): Promise<Result<PluginState>>

    request(input: { pluginId: string; method: string; args: unknown[] }): Promise<Result<unknown>>

    listen(callback: (message: PluginMessage) => void): () => void
}
