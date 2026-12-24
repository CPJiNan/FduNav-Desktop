export type IdentityProvider = 'fudan-uis' | 'campus-forum'
export type AccessPermission =
    'net'
    | 'browser'
    | 'browser-session'
    | 'capture'
    | 'service-read'
    | 'service-write'
    | 'file-upload'
    | 'file-download'
    | 'file-save'
    | 'resource-open'
    | IdentityProvider
export const accessLabels: Record<AccessPermission, string> = {
    'service-read': '读取已授权服务的数据', 'service-write': '经确认向已授权服务提交数据',
    'file-upload': '选择并上传本地文件', 'file-download': '读取已授权服务的文件',
    'file-save': '通过系统另存为对话框保存文件',
    'resource-open': '打开已授权服务的资源原页',
    net: '访问外部接口', browser: '打开交互网页', capture: '读取获准的网页数据',
    'browser-session': '使用临时登录会话打开或读取获准网页，登录返回后可在后台查询',
    'fudan-uis': '使用复旦统一身份', 'campus-forum': '使用校内社区身份'
}

export interface ExternalRequest {
    url: string
    requestId?: string
    sessionId?: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
    headers?: Record<string, string>
    body?: string | Record<string, unknown>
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

export interface ServiceRequest {
    service: string
    operation: string
    requestId: string
    params?: Record<string, string>
}

export interface RemoteFile {
    id: string
    name: string
}

export interface FileContent {
    bytes: Uint8Array
    type: string
}

export interface FileSaveRequest {
    requestId: string
    suggestedName: string
    content: FileContent
}

export interface FileSaveResult {
    saved: boolean
}

export function validFileSaveRequest(input: unknown): input is FileSaveRequest {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !('requestId' in input) || typeof input.requestId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(input.requestId) ||
        !('suggestedName' in input) || typeof input.suggestedName !== 'string' || input.suggestedName.length > 180 ||
        !('content' in input)) return false
    return validFileContent(input.content)
}

function validFileContent(content: unknown): content is FileContent {
    if (!content || typeof content !== 'object' || Array.isArray(content) ||
        !('type' in content) || typeof content.type !== 'string' || content.type.length > 100 ||
        !('bytes' in content) || !(content.bytes instanceof Uint8Array)) return false
    const bytes = content.bytes
    return bytes.buffer instanceof ArrayBuffer && bytes.byteLength > 0 && bytes.buffer.byteLength <= 32 * 1024 * 1024
}

export interface MediaOpenOptions {
    url: string
    auth?: IdentityProvider
}

export interface MediaOpenResult {
    src: string
    expiresAt: number
}

export interface PluginAccess {
    media: {
        open(options: MediaOpenOptions): Promise<MediaOpenResult>
    }
    transfer: {
        upload<T = unknown>(request: ServiceRequest): Promise<T | null>
        download(request: ServiceRequest): Promise<FileContent>
        save(request: FileSaveRequest): Promise<FileSaveResult>
    }
    net: {
        request<T = unknown>(request: ServiceRequest): Promise<T>
        fetch(request: ExternalRequest): Promise<{
            status: number;
            ok: boolean;
            headers: Record<string, string>;
            body: unknown
        }>
        abort(requestId: string): Promise<void>
    }
    browser: {
        openResource(request: ServiceRequest): Promise<void>
        open(options: BrowserOptions | {sessionId: string; url: string}): Promise<{ sessionId: string }>
        waitForReturn?(sessionId: string, url: string): Promise<void>
        captureResponses(sessionId: string, options: CaptureOptions): Promise<CaptureResult>
        close(sessionId: string): Promise<void>
    }
    auth: {
        getStatus(provider: IdentityProvider): Promise<{ signedIn: boolean; status: string; account?: string | null }>
    }
}
