import type {Result} from './accounts'

export type NativeHelperResult =
    | {ok: true; status: 'unbound' | 'bound' | 'running' | 'started'}
    | {ok: false; code: 'cancelled' | 'denied' | 'changed' | 'busy' | 'failed' | 'unsupported'; error: string}

export interface PluginNativeHelperBridge {
    invoke(pluginId: string, action: 'status' | 'wake'): Promise<NativeHelperResult>

    // Host-only management. Never expose these through PluginServices or the plugin SDK.
    list?(): Promise<Result<string[]>>
    revoke?(pluginId: string): Promise<Result<void>>
}
