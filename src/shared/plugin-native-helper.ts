import type {Result} from './accounts'

export type NativeHelperResult =
    | { ok: true; status: 'unbound' | 'bound' | 'running' | 'started'; bundled?: true }
    | { ok: false; code: 'cancelled' | 'denied' | 'changed' | 'busy' | 'failed' | 'unsupported'; error: string }

export interface PluginNativeHelperBridge {
    invoke(pluginId: string, action: 'status' | 'wake'): Promise<NativeHelperResult>

    list?(): Promise<Result<string[]>>

    revoke?(pluginId: string): Promise<Result<void>>
}
