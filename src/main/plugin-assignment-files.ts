import {load} from 'cheerio'
import type {BrowserWindow} from 'electron'
import type {IncomingMessage} from 'node:http'
import {request} from 'node:https'
import type {AccountService} from './accounts'
import {ELEARNING} from './elearning'
import {storageAddress} from './elearning-storage'
import {isHostPermission} from './plugin-hosts'
import {fields, numericId, parseElearning} from './plugin-submission'
import type {AssignmentFile} from '../shared/plugin-access'

const limit = 32 * 1024 * 1024
const downloads = new Set<BrowserWindow>()

export function assignmentFileRequest(input: unknown) {
    if (!fields(input) || typeof input.requestId !== 'string' || !/^[\w-]{1,80}$/.test(input.requestId))
        throw new Error('附件请求无效')
    return {
        requestId: input.requestId, courseId: numericId(input.courseId), assignmentId: numericId(input.assignmentId),
        fileId: input.fileId === undefined ? null : numericId(input.fileId)
    }
}

function linkedId(link: string, courseId: string) {
    if (!URL.canParse(link, ELEARNING)) return
    const url = new URL(link, ELEARNING)
    if (url.protocol !== 'https:' || url.origin !== ELEARNING || url.username || url.password) return
    const match = /^\/(?:api\/v1\/)?(?:courses\/(\d+)\/)?files\/([1-9]\d{0,19})(?:\/(?:download|preview))?\/?$/.exec(url.pathname)
    if (match && (!match[1] || match[1] === courseId)) return match[2]
}

function extractFiles(description: unknown, courseId: string) {
    const files = new Map<string, AssignmentFile>()
    if (typeof description !== 'string') return files
    const $ = load(description)
    $('a[href], img[src], img[data-src], [data-api-endpoint], iframe[src], object[data]').each((_, node) => {
        const element = $(node)
        for (const attribute of ['data-api-endpoint', 'href', 'src', 'data-src', 'data']) {
            const link = element.attr(attribute)
            const id = link && linkedId(link, courseId)
            if (!id) continue
            const label = element.attr('title') || element.attr('alt') || element.text()
            const name = label.trim().slice(0, 240) || '附件 ' + id
            if (!files.has(id)) files.set(id, {id, name})
            break
        }
    })
    return files
}

function fileType(data: Buffer) {
    if (data.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
    if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
    if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg'
    if (/^GIF8[79]a/.test(data.subarray(0, 6).toString())) return 'image/gif'
    if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
    if (data.subarray(0, 2).toString() === 'BM') return 'image/bmp'
    if (/^ftyp(?:avif|avis)$/.test(data.subarray(4, 12).toString())) return 'image/avif'
    if (/^\s*</.test(data.subarray(0, 128).toString())) {
        throw new Error('服务器返回了网页，请打开作业原页确认登录和文件权限')
    }
    throw new Error('无法预览该格式，请打开作业原页查看')
}

async function readBytes(response: IncomingMessage) {
    if (response.statusCode !== 200) throw new Error(`附件下载失败（HTTP ${response.statusCode ?? 0}），请核对文件权限`)
    if (Number(response.headers['content-length']) > limit) throw new Error('附件超过 32 MiB，请打开作业原页')
    const parts: Buffer[] = []
    let size = 0
    for await (const part of response as AsyncIterable<unknown>) {
        if (!Buffer.isBuffer(part)) throw new Error('附件数据无效')
        size += part.length
        if (size > limit) throw new Error('附件超过 32 MiB，请打开作业原页')
        parts.push(part)
    }
    const data = Buffer.concat(parts, size)
    return {type: fileType(data), bytes: new Uint8Array(data)}
}

async function download(start: URL, accounts: AccountService, signal: AbortSignal, check: () => void) {
    let url = start
    let external = false
    for (let hop = 0; hop <= 4; hop++) {
        if (url.protocol !== 'https:' || url.username || url.password || url.port || !isHostPermission(url.origin))
            throw new Error('附件下载地址未获准')
        const sameOrigin = url.origin === ELEARNING
        if (external && sameOrigin) throw new Error('请在原页重新认证')
        external = !sameOrigin
        const address = await storageAddress(url.hostname, signal)
        check()
        signal.throwIfAborted()
        const headers = external ? {} : {cookie: accounts.pluginCookie(url.href)}
        const response = await new Promise<IncomingMessage>((resolve, reject) => {
            const req = request({
                protocol: 'https:', hostname: url.hostname, servername: url.hostname, agent: false,
                path: url.pathname + url.search, signal, headers, family: 4, rejectUnauthorized: true,
                lookup: (_host, _options, callback) => { callback(null, address, 4) }
            }, resolve)
            req.on('error', () => { reject(new Error('附件连接失败，请重试或打开作业原页')) })
            req.end()
        })
        try {
            if (response.headers.location && [301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
                url = new URL(response.headers.location, url)
                continue
            }
            return await readBytes(response)
        } finally {
            response.destroy()
        }
    }
    throw new Error('附件跳转次数过多')
}

export async function accessAssignmentFiles(action: string, input: ReturnType<typeof assignmentFileRequest>,
                                            accounts: AccountService, parent: BrowserWindow,
                                            signal: AbortSignal, check: () => void) {
    const {courseId, assignmentId, fileId} = input
    const path = '/courses/' + courseId + '/assignments/' + assignmentId
    if (action === 'elearning.openAssignment') return accounts.openPageWithBrowser(ELEARNING + path, parent)
    const reading = action === 'elearning.readAttachment'
    if (reading && downloads.has(parent)) throw new Error('已有附件正在加载，请稍后重试')
    if (reading) downloads.add(parent)
    try {
        const ensure = () => {
            signal.throwIfAborted()
            check()
        }
        const result = await accounts.withServiceSession(async read => {
            ensure()
            const task = await read(ELEARNING + '/api/v1' + path, parseElearning)
            ensure()
            if (numericId(task.id) !== assignmentId || numericId(task.course_id) !== courseId ||
                task.locked_for_user === true || task.published === false) throw new Error('作业尚未开放')
            const files = extractFiles(task.description, courseId)
            if (!reading) return [...files.values()]
            if (!fileId || !files.has(fileId)) throw new Error('此附件不属于当前作业')
            const meta = await read(ELEARNING + '/api/v1/courses/' + courseId + '/files/' + fileId, parseElearning)
            ensure()
            if (numericId(meta.id) !== fileId) throw new Error('附件编号与作业引用不匹配')
            if (meta.locked_for_user === true) throw new Error('eLearning 已锁定此附件，请在作业原页核对开放时间')
            if (typeof meta.size === 'number' && meta.size > limit) throw new Error('附件超过 32 MiB，请打开作业原页')
            if (typeof meta.url === 'string' && linkedId(meta.url, courseId) === fileId) {
                const file = new URL(meta.url, ELEARNING)
                if (/\/download\/?$/.test(file.pathname)) return file
            }
            return new URL('/courses/' + courseId + '/files/' + fileId + '/download', ELEARNING)
        }, parent, false)
        ensure()
        if (Array.isArray(result)) return result
        return await download(result, accounts, signal, check)
    } finally {
        if (reading) downloads.delete(parent)
    }
}
