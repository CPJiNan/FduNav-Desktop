export type IdentityProvider = 'fudan-uis' | 'campus-forum'
export type AccessPermission = 'net' | 'browser' | 'capture' | 'elearning-submit' | 'elearning-files' | IdentityProvider
export const accessLabels: Record<AccessPermission, string> = {
    'elearning-files': '读取 eLearning 作业题目附件',
    'elearning-submit': '经本人确认提交 eLearning 作业',
    net: '访问外部接口', browser: '打开交互网页', capture: '读取获准的网页数据',
    'fudan-uis': '使用复旦统一身份', 'campus-forum': '使用校内社区身份'
}

export interface ExternalRequest {
    url: string
    requestId?: string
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

export type AssignmentSubmission = {
    requestId: string
    courseId: string
    assignmentId: string
} & ({type: 'file'} | {type: 'text'; text: string})

export interface SubmissionReceipt {
    submittedAt: string
    attempt: number
}

export interface PendingAssignment {
    courseId: string
    assignmentId: string
    course: string
    title: string
    description: string
    dueAt: string | null
    text: boolean
    file: boolean
    extensions: string
    locked: boolean
}

export interface AssignmentFile {
    id: string
    name: string
}

export interface AssignmentFileRequest {
    courseId: string
    assignmentId: string
    requestId: string
}

export interface PluginAccess {
    elearning: {
        attachments(input: AssignmentFileRequest): Promise<AssignmentFile[]>
        readAttachment(input: AssignmentFileRequest & {fileId: string}): Promise<{bytes: Uint8Array; type: string}>
        openAssignment(input: AssignmentFileRequest): Promise<void>
        pending(): Promise<PendingAssignment[]>
        isPending(courseId: string, assignmentId: string): Promise<boolean>
        submit(input: AssignmentSubmission): Promise<SubmissionReceipt | null>
    }
    net: {
        fetch(request: ExternalRequest): Promise<{
            status: number;
            ok: boolean;
            headers: Record<string, string>;
            body: unknown
        }>
        abort(requestId: string): Promise<void>
    }
    browser: {
        open(options: BrowserOptions): Promise<{ sessionId: string }>
        captureResponses(sessionId: string, options: CaptureOptions): Promise<CaptureResult>
        close(sessionId: string): Promise<void>
    }
    auth: {
        getStatus(provider: IdentityProvider): Promise<{ signedIn: boolean; status: string; account?: string | null }>
    }
}
