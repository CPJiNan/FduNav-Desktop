import {dialog, type BrowserWindow} from 'electron'
import {pipeline} from 'node:stream/promises'
import {openAsBlob} from 'node:fs'
import {lstat} from 'node:fs/promises'
import {basename, extname} from 'node:path'
import type {AssignmentSubmission, PendingAssignment, SubmissionReceipt} from '../shared/plugin-access'
import type {AccountService} from './accounts'
import {ELEARNING, fetchAssignments, isUnfinishedAssignment, type ServiceRead} from './elearning'
import {storageAddress} from './elearning-storage'
import {request} from 'node:https'
import type {IncomingMessage} from 'node:http'
import {isHostPermission} from './plugin-hosts'
import {limitedBody} from './plugin-network'

class SubmissionError extends Error {}

type Fields = Record<string, unknown>
const busy = new Set<BrowserWindow>()

export function fields(value: unknown): value is Fields {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseElearning(text: string) {
    const data: unknown = JSON.parse(text.replace(/^\s*while\(1\);\s*/, ''))
    if (!fields(data)) throw new SubmissionError('eLearning 响应无效')
    return data
}

export function numericId(value: unknown) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
    if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)) return value
    throw new SubmissionError('eLearning 编号无效')
}

function stringList(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string') : []
}

export async function pendingAssignments(read: ServiceRead) {
    const items: PendingAssignment[] = []
    for (const {course, assignment, submission} of await fetchAssignments(read)) {
        const assignmentId = numericId(assignment.id)
        if (numericId(submission.assignment_id) !== assignmentId) throw new SubmissionError('作业与提交记录不匹配')
        const types = stringList(assignment.submission_types)
        if (!isUnfinishedAssignment(submission) || types.includes('none')) continue
        const due = Object.hasOwn(submission, 'cached_due_date') ? submission.cached_due_date : assignment.due_at
        const courseId = numericId(course.id)
        items.push({
            courseId, assignmentId,
            course: typeof course.name === 'string' ? course.name : courseId,
            title: typeof assignment.name === 'string' ? assignment.name : assignmentId,
            description: typeof assignment.description === 'string' ? assignment.description : '',
            dueAt: typeof due === 'string' ? due : null,
            text: types.includes('online_text_entry'), file: types.includes('online_upload'),
            extensions: stringList(assignment.allowed_extensions).join('、'), locked: assignment.locked_for_user === true
        })
    }
    return items
}

export async function checkPending(read: ServiceRead, input: unknown) {
    if (!fields(input)) throw new SubmissionError('作业编号无效')
    const courseId = numericId(input.courseId)
    const assignmentId = numericId(input.assignmentId)
    const url = ELEARNING + '/api/v1/courses/' + courseId + '/assignments/' + assignmentId + '/submissions/self'
    const submission = await read(url, parseElearning)
    return numericId(submission.assignment_id) === assignmentId && isUnfinishedAssignment(submission)
}

export function submissionInput(input: unknown): AssignmentSubmission {
    if (!fields(input) || typeof input.requestId !== 'string' || !/^[\w-]{1,80}$/.test(input.requestId)) {
        throw new SubmissionError('提交请求无效')
    }
    const ids = {
        requestId: input.requestId, courseId: numericId(input.courseId), assignmentId: numericId(input.assignmentId)
    }
    if (input.type === 'file') return {...ids, type: 'file'}
    if (input.type === 'text' && typeof input.text === 'string' && input.text.trim() && input.text.length <= 1000 &&
        !/[\p{Cc}\p{Cf}]/u.test(input.text.replace(/[\n\r\t]/g, ''))) {
        return {...ids, type: 'text', text: input.text}
    }
    throw new SubmissionError('仅支持单文件或 1 至 1000 字的纯文本')
}

async function* chunks(body: NonNullable<Response['body']>) {
    const reader = body.getReader()
    try {
        while (true) {
            const item = await reader.read()
            if (item.done) return
            yield item.value
        }
    } finally {
        await reader.cancel()
    }
}

async function responseData(response: Response) {
    if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new SubmissionError(`eLearning 请求失败（HTTP ${response.status}），请在网页核对提交记录`)
    }
    return parseElearning((await limitedBody(chunks(response.body))).toString('utf8'))
}

function authenticated(accounts: AccountService, url: string) {
    const cookie = accounts.pluginCookie(url)
    const token = /(?:^|;\s*)_csrf_token=([^;]+)/.exec(cookie)
    if (!token) throw new SubmissionError('缺少 eLearning 验证信息，请重新同步作业')
    return {cookie, 'X-CSRF-Token': decodeURIComponent(token[1]), origin: ELEARNING, accept: 'application/json'}
}

async function readAttachment(path: string, extensions: unknown) {
    const name = basename(path)
    if (/[\p{Cc}\p{Cf}]/u.test(name) || !(await lstat(path)).isFile()) throw new SubmissionError('无效的作业附件')
    if (Array.isArray(extensions) && extensions.length && !extensions.some((item: unknown) =>
        typeof item === 'string' && item.toLowerCase() === extname(name).slice(1).toLowerCase())) {
        throw new SubmissionError('文件扩展名不符合作业要求')
    }
    const blob = await openAsBlob(path, {type: 'application/octet-stream'})
    if (!blob.size) throw new SubmissionError('附件不能为空')
    return {name, blob}
}

type Attachment = NonNullable<Awaited<ReturnType<typeof readAttachment>>>

async function selectFiles(parent: BrowserWindow, title: string, extensions: unknown, check: () => void) {
    const choice = await dialog.showOpenDialog(parent, {
        title: '提交作业 · ' + title, buttonLabel: '上传并提交',
        properties: ['openFile', 'multiSelections']
    })
    check()
    if (choice.canceled || !choice.filePaths.length) return null
    const files: Attachment[] = []
    for (const path of new Set(choice.filePaths)) {
        check()
        files.push(await readAttachment(path, extensions))
    }
    return files
}

function storageUrl(value: string, base = ELEARNING) {
    const url = new URL(value, base)
    if (url.protocol === 'http:' && url.hostname === new URL(ELEARNING).hostname && !url.port) url.protocol = 'https:'
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !isHostPermission(url.origin)) {
        throw new SubmissionError('上传地址不安全，请在 eLearning 网页提交')
    }
    return url
}

async function encodeBody(body: URLSearchParams | FormData) {
    if (body instanceof URLSearchParams) {
        return {encoded: new Response(body), length: Buffer.byteLength(body.toString())}
    }
    const metadata = new FormData()
    let fileSize = 0
    for (const [key, value] of body.entries()) {
        if (typeof value === 'string') metadata.append(key, value)
        else {
            metadata.append(key, new Blob([], {type: value.type}), value.name)
            fileSize += value.size
        }
    }
    const probe = new Response(metadata)
    const encoded = new Response(body)
    const length = (await probe.arrayBuffer()).byteLength + fileSize
    return {encoded, length}
}

async function authenticatedRequest(accounts: AccountService, source: URL, body: URLSearchParams | FormData | undefined,
                                    signal: AbortSignal, check: () => void) {
    if (source.protocol !== 'https:' || source.origin !== ELEARNING || source.username || source.password) {
        throw new SubmissionError('拒绝向非 eLearning 地址发送认证请求')
    }
    const payload = body ? await encodeBody(body) : null
    check()
    signal.throwIfAborted()
    const headers: Record<string, string> = authenticated(accounts, source.href)
    if (payload) {
        headers['content-type'] = payload.encoded.headers.get('content-type') ?? ''
        headers['content-length'] = String(payload.length)
    }
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = request({
            protocol: 'https:', hostname: 'elearning.fudan.edu.cn', port: 443,
            path: source.pathname + source.search, method: body ? 'POST' : 'GET',
            headers, signal, rejectUnauthorized: true
        }, resolve)
        req.on('error', reject)
        const stream = payload?.encoded.body
        if (stream) {
            void pipeline(chunks(stream), req, {signal}).catch(reject)
        } else {
            req.end()
        }
    })
    try {
        const status = response.statusCode ?? 502
        const location = response.headers.location
        const data = status === 200 || status === 201 ? new Uint8Array(await limitedBody(response)) : null
        return new Response(data, {status, headers: location ? {location} : undefined})
    } finally {
        response.destroy()
    }
}

async function externalUpload(url: URL, form: FormData, signal: AbortSignal, check: () => void) {
    const address = await storageAddress(url.hostname, signal)
    const {encoded, length} = await encodeBody(form)
    check()
    signal.throwIfAborted()
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = request(url, {
            method: 'POST', agent: false, family: 4, signal, servername: url.hostname, rejectUnauthorized: true,
            headers: {'content-type': encoded.headers.get('content-type') ?? '', 'content-length': length},
            lookup: (_host, _options, callback) => {
                callback(null, address, 4)
            }
        }, resolve)
        req.on('error', (error: NodeJS.ErrnoException) => {
            reject(new SubmissionError(`附件上传到 ${url.hostname} 失败（${error.code ?? '网络异常'}）`))
        })
        if (!encoded.body) {
            req.destroy(new Error('无法读取附件'))
            return
        }
        void pipeline(chunks(encoded.body), req, {signal}).catch(reject)
    })
    try {
        const status = response.statusCode ?? 502
        const location = response.headers.location
        if (location && (status === 201 || status >= 300 && status < 400)) {
            return new Response(null, {status, headers: {location}})
        }
        if (status !== 200 && status !== 201) throw new SubmissionError(`附件上传失败（HTTP ${status}）`)
        return new Response(new Uint8Array(await limitedBody(response)), {status})
    } finally {
        response.destroy()
    }
}

async function upload(file: Attachment, send: (url: string, body?: URLSearchParams | FormData) => Promise<Response>,
                      base: string, signal: AbortSignal, check: () => void) {
    const params = new URLSearchParams({name: file.name, size: String(file.blob.size), content_type: file.blob.type})
    const ticket = await responseData(await send(base + '/self/files', params))
    if (typeof ticket.upload_url !== 'string' || !fields(ticket.upload_params)) throw new SubmissionError('上传授权无效')
    const form = new FormData()
    for (const [key, value] of Object.entries(ticket.upload_params)) {
        if (typeof value !== 'string' && typeof value !== 'number') throw new SubmissionError('上传参数无效')
        form.append(key, String(value))
    }
    form.append('file', file.blob, file.name)
    const target = storageUrl(ticket.upload_url)
    const result = target.origin === ELEARNING ? await send(target.href, form)
        : await externalUpload(target, form, signal, check)
    const location = result.headers.get('location')
    if (location && [201, 301, 302, 303, 307, 308].includes(result.status)) {
        await result.body?.cancel()
        const confirm = storageUrl(location, target.href)
        if (confirm.origin !== ELEARNING) throw new SubmissionError('附件确认地址不属于 eLearning，请在网页核对')
        return responseData(await send(confirm.href))
    }
    return responseData(result)
}

function textBody(text: string) {
    return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r\n?|\n/g, '<br>')
}

function receipt(data: Fields, assignmentId: string): SubmissionReceipt {
    if (numericId(data.assignment_id) !== assignmentId || typeof data.submitted_at !== 'string' ||
        !Number.isFinite(Date.parse(data.submitted_at)) || typeof data.attempt !== 'number' ||
        !Number.isSafeInteger(data.attempt) || data.attempt < 1) throw new SubmissionError('请在网页核对作业提交结果')
    return {submittedAt: data.submitted_at, attempt: data.attempt}
}

async function approve(input: AssignmentSubmission, assignment: Fields, parent: BrowserWindow,
                       check: () => void, abort: AbortSignal) {
    const mode = input.type === 'file' ? 'online_upload' : 'online_text_entry'
    if (numericId(assignment.id) !== input.assignmentId || numericId(assignment.course_id) !== input.courseId ||
        typeof assignment.name !== 'string' || assignment.locked_for_user === true || assignment.published === false ||
        !Array.isArray(assignment.submission_types) || !assignment.submission_types.includes(mode)) {
        throw new SubmissionError('作业已锁定或不支持该提交方式')
    }
    if (input.type === 'file') {
        const files = await selectFiles(parent, assignment.name, assignment.allowed_extensions, check)
        check()
        return files ? {files, mode} : null
    }
    const choice = await dialog.showMessageBox(parent, {
        type: 'question', message: '确认提交「' + assignment.name + '」？',
        detail: [input.text, '提交可能占用一次机会，请核对内容。'].join('\n\n'),
        buttons: ['取消', '提交'], defaultId: 0, cancelId: 0, signal: abort
    })
    check()
    if (choice.response !== 1) return null
    return {files: null, mode}
}

export async function submitAssignment(input: AssignmentSubmission, accounts: AccountService, parent: BrowserWindow,
                                       check: () => void, abort: AbortSignal) {
    if (busy.has(parent)) throw new SubmissionError('已有作业正在提交')
    busy.add(parent)
    let stage = '读取作业'
    try {
        const url = ELEARNING + '/api/v1/courses/' + input.courseId + '/assignments/' + input.assignmentId
        const assignment = await accounts.withServiceSession(read => read(url, parseElearning), parent)
        check()
        const approved = await approve(input, assignment, parent, check, abort)
        if (!approved) return null
        const {files, mode} = approved
        const signal = AbortSignal.any([abort, AbortSignal.timeout(files ? 30 * 60_000 : 180000)])
        const send = (target: string, body?: URLSearchParams | FormData) => {
            check()
            const source = new URL(target)
            return authenticatedRequest(accounts, source, body, signal, check)
        }
        const base = url + '/submissions'
        const params = new URLSearchParams({'submission[submission_type]': mode})
        const expected = new Set<string>()
        if (files) {
            stage = '上传附件'
            for (const [index, file] of files.entries()) {
                try {
                    const uploaded = await upload(file, send, base, signal, check)
                    const id = numericId(uploaded.id)
                    if (expected.has(id)) throw new SubmissionError('服务器返回了重复附件编号')
                    expected.add(id)
                    params.append('submission[file_ids][]', id)
                } catch (error) {
                    const reason = error instanceof SubmissionError ? '。' + error.message : ''
                    throw new SubmissionError('第 ' + (index + 1) + '/' + files.length +
                        ' 个附件上传失败（' + file.name + '），尚未提交作业' + reason)
                }
            }
        } else if (input.type === 'text') {
            params.set('submission[body]', textBody(input.text))
        }
        stage = '提交作业'
        const result = await responseData(await send(base, params))
        stage = '核对提交回执'
        const current = await responseData(await send(base + '/self'))
        check()
        const saved = receipt(current, input.assignmentId)
        if (saved.attempt !== receipt(result, input.assignmentId).attempt) throw new SubmissionError('提交次数不一致，请在网页核对')
        if (expected.size) {
            const actual = new Set(Array.isArray(current.attachments)
                ? current.attachments.filter(fields).map(item => numericId(item.id))
                : [])
            if (actual.size !== expected.size || [...expected].some(id => !actual.has(id))) {
                throw new SubmissionError('附件记录不一致，请在网页核对')
            }
        }
        return saved
    } catch (error) {
        if (error instanceof SubmissionError) throw error
        throw new SubmissionError(stage + '中断，请在 eLearning 核对提交状态后再试')
    } finally {
        busy.delete(parent)
    }
}
