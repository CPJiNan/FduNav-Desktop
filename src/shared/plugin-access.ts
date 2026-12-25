export type IdentityProvider = 'fudan-uis' | 'campus-forum'

export interface ExternalRequest {
    url: string
    requestId?: string
    sessionId?: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
    headers?: Record<string, string>
    body?: string | Uint8Array | Record<string, unknown>
    responseType?: 'text' | 'json' | 'base64' | 'dataUrl'
    responseHeaders?: string[]
    timeoutMs?: number
    auth?: IdentityProvider
}

export type CaptureMethod = 'GET' | 'POST'

export interface CaptureRule {
    name: string
    urlPattern: string
    method?: CaptureMethod
}

export interface CapturedResponse {
    url: string
    status: number
    headers: Record<string, string>
    body: unknown
}

export type CaptureResult = Record<string, CapturedResponse | CapturedResponse[] | null>

export interface CaptureOptions {
    rules: CaptureRule[]
    responseHeaders?: string[]
    timeoutMs?: number
    multiple?: boolean
}

export interface BrowserOptions {
    url: string
    title?: string
    allowedOrigins: string[]
    auth?: 'fudan-uis'
    capture?: CaptureOptions
}

export interface MediaOpenOptions {
    url: string
    auth?: IdentityProvider
}

export interface MediaOpenResult {
    src: string
    expiresAt: number
}

export interface SessionResponse {
    status: number
    ok: boolean
    headers: Record<string, string>
    body: unknown
}
