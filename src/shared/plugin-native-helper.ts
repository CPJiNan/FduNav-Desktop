import type {Result} from './accounts'

export type NativeHelperResult =
    | { ok: true; status: 'unbound' | 'bound' | 'running' | 'started'; bundled?: true }
    | { ok: false; code: 'cancelled' | 'denied' | 'changed' | 'busy' | 'failed' | 'unsupported'; error: string }

export interface NativeHelperDetails {
    id: string
    name: string
    version: string
    source: string
    file: string
    sha256: string
}

export interface NativeHelperPrompt extends NativeHelperDetails {
    decide(allowed: boolean): void
}

export interface HelperLlmTarget {
    baseUrl: string
    model: string
}

export type HelperLlmAction = 'status' | 'activate' | 'restore'

export interface PluginNativeHelperBridge {
    llm(pluginId: string, action: HelperLlmAction, target?: HelperLlmTarget): Promise<boolean>

    invoke(pluginId: string, action: 'status' | 'wake'): Promise<NativeHelperResult>

    onConsent(listener: (request: NativeHelperPrompt | null) => void): () => void

    list?(): Promise<Result<string[]>>

    revoke?(pluginId: string): Promise<Result<void>>
}
