import {Readable} from 'node:stream'
import {limitedBody} from './plugin-network'
import type {CampusAuthService} from './campus-auth'
import {ResearchError} from './research-error'

export interface CampusPost {
    holeId: number
    floorId: number
    content: string
    timeCreated: string
    timeUpdated: string | null
    truncated: boolean
    redacted: boolean
}

export interface CampusThread {
    id: number
    timeCreated: string
    timeUpdated: string | null
    reply: number | null
}

export interface CampusPage {
    results: CampusPost[]
    offset: number
    limit: number
    rawCount: number
    nextOffset: number | null
    complete: false
    thread?: CampusThread
}

export interface CourseGroupSummary {
    id: number
    name: string
    code: string | null
    department: string | null
    credits: string | null
    weekHour: number | null
    courseCount: number | null
    reviewCount: number | null
    teachers: string[]
}

export interface CourseReviewItem {
    courseGroupId: number
    courseId: number
    reviewId: number
    courseCode: string | null
    courseName: string | null
    teachers: string
    term: string
    title: string
    content: string
    rank: string
    helpful: number
    timeCreated: string | null
    truncated: boolean
    redacted: boolean
}

export interface CourseSearchPage {
    results: CourseGroupSummary[]
}

export interface CourseReviewPage {
    group: CourseGroupSummary
    results: CourseReviewItem[]
    offset: number
    limit: number
    rawCount: number
    totalCount: number
    nextOffset: number | null
    complete: false
}

export class CampusBudget {
    pages = 0
    seen = new Set<string>()

    constructor(public maxPages: number) {
    }

    consume() {
        if (this.pages >= this.maxPages) {
            throw new ResearchError('campus_page_budget_exhausted', '本轮校内分页预算已用完。', 429)
        }
        this.pages++
    }
}

const rankWords = {
    overall: ['特别差评', '差评', '中等', '好评', '特别好评'],
    content: ['硬核', '较难', '中等', '容易', '非常容易'],
    workload: ['非常大', '较大', '中等', '较小', '非常小'],
    assessment: ['非常严格', '严格', '中等', '宽松', '非常宽松'],
} as const

function levelWord(words: readonly string[], level: number | null): string | null {
    if (level === null || level < 1 || level > 5) return null
    return `${words[level - 1]}（${level}/5）`
}

function rankText(value: unknown): string {
    if (!isRecord(value)) return ''
    const level = (raw: unknown, invert: boolean): number | null => {
        if (!Number.isSafeInteger(raw) || (raw as number) < 1 || (raw as number) > 5) return null
        return invert ? 6 - (raw as number) : raw as number
    }
    const parts = [
        ['总体', levelWord(rankWords.overall, level(value.overall, false))],
        ['课程风格', levelWord(rankWords.content, level(value.content, true))],
        ['工作量', levelWord(rankWords.workload, level(value.workload, true))],
        ['考核要求', levelWord(rankWords.assessment, level(value.assessment, false))],
    ].filter((item): item is [string, string] => !!item[1]).map(([label, word]) => `${label} ${word}`)
    return parts.join(' · ')
}

function textOf(value: unknown, max: number): string | null {
    if (typeof value !== 'string') return null
    const text = value.trim()
    return text && text.length <= max ? text : null
}

function countOf(value: unknown): number | null {
    return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : null
}

function groupSummary(value: unknown): CourseGroupSummary | null {
    if (!isRecord(value) || !positiveInteger(value.id)) return null
    const name = textOf(value.name, 200)
    if (!name) return null
    const credits = Array.isArray(value.credits)
        ? value.credits.filter(item => typeof item === 'number' && Number.isFinite(item)).map(item => `${item}`).join(' / ')
        : ''
    const teachers = Array.isArray(value.course_list)
        ? [...new Set(value.course_list.map(item => isRecord(item) ? textOf(item.teachers, 300) : null)
            .filter((item): item is string => !!item))].slice(0, 12)
        : []
    return {
        id: value.id,
        name,
        code: textOf(value.code, 64),
        department: textOf(value.department, 200),
        credits: credits || null,
        weekHour: countOf(value.week_hour),
        courseCount: countOf(value.course_count),
        reviewCount: countOf(value.review_count),
        teachers,
    }
}

function termText(year: unknown, semester: unknown): string {
    if (typeof year !== 'number' || !Number.isSafeInteger(year) || year < 1900 || year > 2200) return ''
    const season = semester === 1 ? '秋季' : semester === 2 ? '寒假' : semester === 3 ? '春季' : semester === 4 ? '暑假' : ''
    return season ? `${year}~${year + 1}学年-${season}` : `${year}学年`
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function positiveInteger(value: unknown, max = 9_223_372_036_854_775_807): value is number {
    return Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= max
}

function timeText(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 64 || !value.trim()) return null
    return value
}

function optionalTime(value: unknown): string | null {
    if (value === undefined || value === null) return null
    return timeText(value)
}

export function floorRecord(value: unknown): {
    holeId: number;
    floorId: number;
    content: string;
    timeCreated: string;
    timeUpdated: string | null;
    deleted: boolean
} | null {
    if (!isRecord(value)) return null
    const holeId = value.hole_id
    const floorId = value.id
    const content = value.content
    const created = timeText(value.time_created)
    const updated = optionalTime(value.time_updated)
    if (!positiveInteger(holeId) || !positiveInteger(floorId)) return null
    if (typeof content !== 'string' || content.length > 200_000) return null
    if (!created) return null
    if (value.time_updated !== undefined && value.time_updated !== null && !updated) return null
    if (value.deleted !== undefined && typeof value.deleted !== 'boolean') return null
    return {holeId, floorId, content, timeCreated: created, timeUpdated: updated, deleted: value.deleted === true}
}

export function threadRecord(value: unknown): CampusThread | null {
    if (!isRecord(value) || !positiveInteger(value.id)) return null
    const created = timeText(value.time_created)
    const updated = optionalTime(value.time_updated)
    if (!created) return null
    if (value.reply !== undefined && value.reply !== null && (!Number.isSafeInteger(value.reply) || (value.reply as number) < 0)) return null
    return {
        id: value.id,
        timeCreated: created,
        timeUpdated: updated,
        reply: value.reply === undefined ? null : value.reply as number | null
    }
}

export function redactCampusText(text: string): { text: string; redacted: boolean } {
    let cleaned = text.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[邮箱已隐藏]')
    cleaned = cleaned.replace(/(?<!\d)(?:\+?86[- ]?1|1)[3-9]\d{9}(?!\d)/g, '[手机号已隐藏]')
    return {text: cleaned, redacted: cleaned !== text}
}

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex')

function isAvif(bytes: Buffer): boolean {
    const ftypSize = bytes.readUInt32BE(0)
    if (ftypSize < 16 || ftypSize > bytes.length || ftypSize % 4 !== 0) return false
    // The major brand and compatible brands flank the four-byte minor version.
    const avifBrand = (offset: number) => {
        const brand = bytes.readUInt32BE(offset)
        return brand === 0x61766966 || brand === 0x61766973 // avif / avis
    }
    let branded = avifBrand(8)
    for (let i = 16; !branded && i < ftypSize; i += 4) branded = avifBrand(i)
    if (!branded) return false

    let metadata = false
    let media = false
    for (let i = ftypSize; i < bytes.length;) {
        if (i + 8 > bytes.length) return false
        const size = bytes.readUInt32BE(i) || bytes.length - i
        if (size < 8 || i + size > bytes.length) return false
        const box = bytes.toString('latin1', i + 4, i + 8)
        if ((box === 'meta' || box === 'moov') && size > 16) metadata = true
        if (box === 'mdat' && size > 8) media = true
        i += size
    }
    return metadata && media
}

// Only infer a raster MIME for mislabeled responses. Pixel decoding stays in the renderer.
function forumImageType(bytes: Buffer): string | null {
    const size = bytes.length
    if (size < 24) return null
    if (bytes.subarray(0, 8).equals(pngSignature) && bytes.readUInt32BE(8) === 13 &&
        bytes.toString('latin1', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) && bytes.readUInt32BE(20) &&
        bytes.includes('IDAT', 33) &&
        bytes.subarray(-12).equals(pngEnd)) return 'image/png'
    if (bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff && bytes.readUInt16BE(size - 2) === 0xffd9 &&
        bytes.includes('\xff\xda', 3, 'latin1')) return 'image/jpeg' // Start of scan
    if (['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6)) &&
        bytes.readUInt16LE(6) && bytes.readUInt16LE(8) && bytes.includes(0x2c, 13) &&
        bytes.readUInt16BE(size - 2) === 0x003b) return 'image/gif'
    if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) === size - 8 &&
        bytes.toString('latin1', 8, 12) === 'WEBP') {
        const chunk = bytes.toString('latin1', 12, 16)
        const length = bytes.readUInt32LE(16)
        if (length > size - 20) return null
        if (chunk === 'VP8 ' && length >= 10 && bytes.readUIntBE(23, 3) === 0x9d012a) return 'image/webp'
        if (chunk === 'VP8L' && length >= 5 && bytes[20] === 0x2f) return 'image/webp'
        if (chunk === 'VP8X' && length === 10 && (bytes.includes('VP8 ', 30) ||
            bytes.includes('VP8L', 30) || bytes.includes('ANMF', 30))) return 'image/webp'
    }
    if (bytes.toString('latin1', 4, 8) === 'ftyp' && isAvif(bytes)) return 'image/avif'
    return null
}

interface DatedReview {
    item: CourseReviewItem
    published: number
    revised: number
}

function reviewTime(value: unknown) {
    const text = textOf(value, 64)
    if (!text) return null
    const stamp = Date.parse(text)
    return Number.isFinite(stamp) ? {text, stamp} : null
}

function reviewRecord(value: unknown, context: {
    group: CourseGroupSummary
    courseId: number
    courseCode: string | null
    courseName: string | null
    teachers: string
    term: string
}, maxContentChars: number): DatedReview | null {
    if (!isRecord(value) || !positiveInteger(value.id)) return null
    if (value.deleted === true) return null
    const content = typeof value.content === 'string' ? value.content : ''
    if (!content.trim()) return null
    const cleaned = redactCampusText(content)
    const updated = reviewTime(value.time_updated) ?? reviewTime(value.timeUpdated)
    const created = reviewTime(value.time_created) ?? reviewTime(value.timeCreated) ?? updated
    return {
        published: created?.stamp ?? -Infinity,
        revised: updated?.stamp ?? created?.stamp ?? -Infinity,
        item: {
            courseGroupId: context.group.id,
            courseId: context.courseId,
            reviewId: value.id,
            courseCode: context.courseCode,
            courseName: context.courseName,
            teachers: context.teachers,
            term: context.term,
            title: textOf(value.title, 200) ?? '',
            content: cleaned.text.slice(0, maxContentChars),
            rank: rankText(value.rank),
            helpful: countOf(value.remark) ?? 0,
            timeCreated: created?.text ?? null,
            truncated: cleaned.text.length > maxContentChars,
            redacted: cleaned.redacted,
        }
    }
}

export class CampusResearchService {
    constructor(private auth: CampusAuthService,
                private settings: () => { maxContentChars: number; timeoutMs: number }) {
    }

    async searchPosts(username: string, query: string, offset: number, limit: number,
                      budget: CampusBudget, signal?: AbortSignal): Promise<CampusPage> {
        const text = query.trim()
        if (!text || text.length > 500) throw new ResearchError('invalid_args', '搜索词须为 1–500 个字符。', 400)
        const range = this.range(offset, limit)
        budget.consume()
        const response = await this.get(username, '/floors/search', {
            search: text,
            offset: range.offset,
            size: range.limit
        }, signal)
        const floors = await this.floors(response)
        return this.page(floors, range.offset, range.limit, `search:${text.toLocaleLowerCase()}`, budget)
    }

    async readThread(username: string, holeId: number, offset: number, limit: number,
                     budget: CampusBudget, signal?: AbortSignal): Promise<CampusPage> {
        if (!positiveInteger(holeId)) throw new ResearchError('invalid_args', '洞号无效。', 400)
        const range = this.range(offset, limit)
        budget.consume()
        const detail = threadRecord(await this.json(await this.get(username, `/holes/${holeId}`, undefined, signal)))
        if (!detail || detail.id !== holeId) {
            throw new ResearchError('campus_invalid_response', '旦挞返回了不匹配的帖子。', 502)
        }
        const response = await this.get(username, `/holes/${holeId}/floors`, {
            offset: range.offset,
            size: range.limit
        }, signal)
        return this.page(await this.floors(response), range.offset, range.limit, `thread:${holeId}`, budget, detail)
    }

    async searchCourseReviews(username: string, query: string, limit: number,
                              budget: CampusBudget, signal?: AbortSignal): Promise<CourseSearchPage> {
        const text = query.trim()
        if (!text || text.length > 200) throw new ResearchError('invalid_args', '课评搜索词须为 1–200 个字符。', 400)
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) {
            throw new ResearchError('invalid_args', '课评搜索返回条数须为 1–10。', 400)
        }
        budget.consume()
        const payload = await this.json(await this.get(username, '/v3/course_groups/search', {
            query: text,
            page: 1,
            page_size: limit,
        }, signal))
        if (!isRecord(payload) || !Array.isArray(payload.items) || payload.items.length > limit) {
            throw new ResearchError('campus_invalid_response', '旦挞课评返回格式发生变化，无法安全读取。', 502)
        }
        const results = payload.items.map(groupSummary)
        if (results.some(item => item === null)) {
            throw new ResearchError('campus_invalid_response', '旦挞课评返回格式发生变化，无法安全读取。', 502)
        }
        return {results: results as CourseGroupSummary[]}
    }

    async readCourseReviews(username: string, groupId: number, offset: number, limit: number,
                            budget: CampusBudget, signal?: AbortSignal): Promise<CourseReviewPage> {
        if (!positiveInteger(groupId)) throw new ResearchError('invalid_args', '课程组 ID 无效。', 400)
        const range = this.range(offset, limit, 20)
        budget.consume()
        const payload = await this.json(await this.get(username, `/v3/course_groups/${groupId}`, undefined, signal))
        const group = groupSummary(payload)
        if (!group || group.id !== groupId) {
            throw new ResearchError('campus_invalid_response', '旦挞返回了不匹配的课程组。', 502)
        }
        const {maxContentChars} = this.settings()
        const reviewChars = Math.min(maxContentChars, 1500)
        if (!isRecord(payload) || !Array.isArray(payload.course_list)) {
            throw new ResearchError('campus_invalid_response', '旦挞未返回课程列表。', 502)
        }
        const courses = payload.course_list
        const reviews = new Map<number, DatedReview>()
        for (const courseValue of courses) {
            if (!isRecord(courseValue) || !positiveInteger(courseValue.id)) continue
            const courseCode = textOf(courseValue.code, 64)
            const courseName = textOf(courseValue.name, 200)
            const teachers = textOf(courseValue.teachers, 300) ?? ''
            const term = termText(courseValue.year, courseValue.semester)
            const reviewList = Array.isArray(courseValue.review_list) ? courseValue.review_list : []
            for (const reviewValue of reviewList) {
                const review = reviewRecord(reviewValue, {
                    group, courseId: courseValue.id, courseCode, courseName, teachers, term,
                }, reviewChars)
                if (!review) continue
                const id = review.item.reviewId
                const previous = reviews.get(id)
                if (!previous || review.revised > previous.revised) reviews.set(id, review)
            }
        }
        const ordered = [...reviews.values()].sort((a, b) =>
            a.published === b.published ? b.item.reviewId - a.item.reviewId : b.published - a.published)
        const page = ordered.slice(range.offset, range.offset + range.limit).map(review => review.item)
        return {
            group,
            results: page,
            offset: range.offset,
            limit: range.limit,
            rawCount: page.length,
            totalCount: reviews.size,
            nextOffset: range.offset + page.length < reviews.size ? range.offset + page.length : null,
            complete: false,
        }
    }

    async listPosts(username: string, before: string | null = null, signal?: AbortSignal): Promise<unknown> {
        if (before !== null && (typeof before !== 'string' || before.length > 64 || !Number.isFinite(Date.parse(before)))) {
            throw new ResearchError('invalid_args', '帖子分页时间无效。', 400)
        }
        const response = await this.get(username, '/holes', {
            order: 'time_created',
            size: 10,
            ...(before ? {offset: before} : {})
        }, signal)
        return this.json(response)
    }

    async searchCandidates(username: string, query: string, accurate: boolean, offset: number,
                           endTime: number | null = null, signal?: AbortSignal): Promise<unknown> {
        if (typeof query !== 'string' || !query.trim() || query.length > 128 || typeof accurate !== 'boolean' ||
            !Number.isSafeInteger(offset) || offset < 0 || offset > 10000 ||
            (endTime !== null && (!Number.isSafeInteger(endTime) || endTime <= 0))) {
            throw new ResearchError('invalid_args', '树洞搜索参数无效。', 400)
        }
        const response = await this.get(username, '/floors/search', {
            search: query,
            accurate: String(accurate),
            offset,
            size: 20,
            ...(endTime === null ? {} : {end_time: endTime})
        }, signal)
        return this.json(response)
    }

    async listFloors(username: string, id: number, offset: number, signal?: AbortSignal): Promise<unknown> {
        if (!positiveInteger(id)) throw new ResearchError('invalid_args', '洞号无效。', 400)
        if (!Number.isSafeInteger(offset) || offset < 0) throw new ResearchError('invalid_args', '楼层偏移无效。', 400)
        const response = await this.get(username, `/holes/${id}/floors`, {
            offset,
            size: 30,
            sort: 'asc',
            order_by: 'id'
        }, signal)
        return this.json(response)
    }

    async image(username: string, rawUrl: string, signal?: AbortSignal): Promise<string> {
        let url: URL
        try {
            url = new URL(rawUrl)
        } catch {
            throw new ResearchError('invalid_args', '树洞图片地址无效。', 400)
        }
        if (url.protocol !== 'https:' || url.port || !url.hostname.endsWith('.fduhole.com') ||
            url.username || url.password || url.search.length > 4096) {
            throw new ResearchError('invalid_args', '树洞图片地址无效。', 400)
        }
        const response = await this.auth.getForum(username, url, this.settings().timeoutMs, signal)
        if (!response.ok || !response.body) {
            await response.body?.cancel()
            const errors: Partial<Record<number, [string, string, number]>> = {
                401: ['campus_auth_failed', '旦挞认证已失效，请重新登录。', 401],
                403: ['campus_forbidden', '当前账号无权访问此旦挞资源。', 403],
                404: ['campus_not_found', '旦挞内容不存在。', 404],
                429: ['campus_rate_limited', '旦挞请求被限流，请稍后重试。', 429],
            }
            const mapped = errors[response.status]
            if (mapped) throw new ResearchError(...mapped)
            throw new ResearchError('campus_upstream_error', '旦挞服务返回异常状态。', 502)
        }
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
        const inferType = url.hostname === 'image.fduhole.com' &&
            (type === 'text/plain' || type === 'application/octet-stream')
        if (!inferType && !/^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(type)) {
            await response.body.cancel()
            throw new ResearchError('campus_invalid_response', '树洞图片类型无法识别。', 502)
        }
        const length = Number(response.headers.get('content-length') ?? 0)
        if (length > 8 * 1024 * 1024) {
            await response.body.cancel()
            throw new ResearchError('campus_invalid_response', '树洞图片过大。', 502)
        }
        const bytes = await limitedBody(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0])).catch(error => {
            if (error instanceof RangeError) throw new ResearchError('campus_invalid_response', '树洞图片过大。', 502)
            throw error
        })
        const imageType = inferType ? forumImageType(bytes) : type
        if (!imageType) throw new ResearchError('campus_invalid_response', '树洞图片类型无法识别。', 502)
        return `data:${imageType};base64,${bytes.toString('base64')}`
    }

    private range(offset: number, limit: number, maximum = 50) {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2_147_483_647) {
            throw new ResearchError('invalid_args', '分页偏移无效。', 400)
        }
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
            throw new ResearchError('invalid_args', `每页条数须为 1–${maximum}。`, 400)
        }
        return {offset, limit}
    }

    private async floors(response: Response): Promise<ReturnType<typeof floorRecord>[]> {
        const payload = await this.json(response)
        if (!Array.isArray(payload)) throw new ResearchError('campus_invalid_response', '旦挞响应格式发生变化，无法安全读取。', 502)
        return payload.map(floorRecord)
    }

    private async json(response: Response): Promise<unknown> {
        try {
            return await response.json()
        } catch {
            throw new ResearchError('campus_invalid_response', '旦挞响应格式发生变化，无法安全读取。', 502)
        }
    }

    private async get(username: string, path: string, params: Record<string, string | number> | undefined, signal?: AbortSignal): Promise<Response> {
        const {timeoutMs} = this.settings()
        const response = await this.auth.get(username, path, params, timeoutMs, signal)
        if (response.status >= 200 && response.status < 300) return response
        const errors: Partial<Record<number, [string, string, number]>> = {
            401: ['campus_auth_failed', '旦挞认证已失效，请重新登录。', 401],
            403: ['campus_forbidden', '当前账号无权访问此旦挞资源。', 403],
            404: ['campus_not_found', '旦挞内容不存在。', 404],
            429: ['campus_rate_limited', '旦挞请求被限流，请稍后重试。', 429],
        }
        await response.body?.cancel().catch(() => undefined)
        const mapped = errors[response.status]
        if (mapped) throw new ResearchError(...mapped)
        throw new ResearchError('campus_upstream_error', '旦挞服务返回异常状态。', 502)
    }

    private page(floors: ReturnType<typeof floorRecord>[], offset: number, limit: number, scope: string,
                 budget: CampusBudget, thread?: CampusThread): CampusPage {
        if (floors.some(floor => floor === null)) {
            throw new ResearchError('campus_invalid_response', '旦挞响应格式发生变化，无法安全读取。', 502)
        }
        const valid = floors as Exclude<(typeof floors)[number], null>[]
        if (valid.length > limit || (thread && valid.some(floor => floor.holeId !== thread.id))) {
            throw new ResearchError('campus_invalid_response', '旦挞分页响应与请求不一致。', 502)
        }
        const {maxContentChars} = this.settings()
        const results: CampusPost[] = []
        for (const floor of valid) {
            const key = `${scope}:${floor.holeId}:${floor.floorId}`
            if (budget.seen.has(key) || floor.deleted) continue
            budget.seen.add(key)
            const cleaned = redactCampusText(floor.content)
            results.push({
                holeId: floor.holeId,
                floorId: floor.floorId,
                content: cleaned.text.slice(0, maxContentChars),
                timeCreated: floor.timeCreated,
                timeUpdated: floor.timeUpdated,
                truncated: cleaned.text.length > maxContentChars,
                redacted: cleaned.redacted,
            })
        }
        return {
            results, offset, limit, rawCount: valid.length,
            nextOffset: valid.length === limit ? offset + valid.length : null,
            complete: false, ...(thread ? {thread} : {}),
        }
    }
}
