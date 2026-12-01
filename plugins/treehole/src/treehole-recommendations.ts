import type {ForumPage, ForumPost} from '../../../src/shared/treehole'
import type {Result} from '../../../src/shared/accounts'
import {clickBonus, postTopics, type ClickHistory} from './treehole-topics.ts'

const topics = [
    ['求助', /求助|求问|请教|怎么办|请问/],
    ['学业', /学业|考试|绩点|选课|作业|课程|复习/],
    ['美食', /美食|食堂|好吃|餐厅|外卖/],
    ['生活', /生活|宿舍|寝室|快递|洗衣/],
    ['运动', /运动|跑步|篮球|足球|羽毛球|健身/],
    ['实习', /实习|面试|求职|招聘|秋招/],
    ['交易', /交易|二手|转卖|闲置|转让/],
] as const

export const suggestedInterests = topics.map(([name]) => name)
export interface ForumPreferences { tags: string[]; excluded: string[] }
export const emptyPreferences = (): ForumPreferences => ({tags: [], excluded: []})
const normalize = (text: string) => text.trim().toLowerCase()

export function readPreferences(json: string | null): ForumPreferences {
    if (!json) return emptyPreferences()
    const value = JSON.parse(json)
    const strings = (items: unknown): string[] => Array.isArray(items)
        ? [...new Set<string>(items.filter(tag => typeof tag === 'string' && tag.trim()))] : []
    const tags = strings(value?.tags)
    const selected = new Set(tags.map(normalize))
    return {tags, excluded: strings(value?.excluded).filter(tag => !selected.has(normalize(tag)))}
}

function matches(tag: string, labels: string[], text: string) {
    return labels.includes(tag) || text.includes(tag) || topics.some(([name, rule]) => name === tag && rule.test(text))
}

export function excludedPost(post: ForumPost, excluded: string[]) {
    const text = normalize(post.first?.text ?? '')
    return excluded.some(tag => matches(normalize(tag), post.tags.map(normalize), text))
}

export function baseScore(post: ForumPost, now: number) {
    const hours = Math.max(0, (now - Date.parse(post.created)) / 3_600_000)
    const views = Math.min(1, Math.log1p(post.views) / Math.log(1501))
    const replies = Math.min(1, Math.log1p(post.replies) / Math.log(81))
    const lastReply = post.last && post.last.id !== post.first?.id ? Date.parse(post.last.created) : NaN
    const discussion = Number.isFinite(lastReply) ? 0.7 / (1 + Math.max(0, now - lastReply) / 86_400_000) : 0
    return 3 * views + 3.5 * replies + 1.6 / (1 + hours / 24) + discussion
}

export function rankPosts(posts: ForumPost[], profile: ForumPreferences, now = Date.now(), bonuses = new Map<number, number>(), promoted?: Set<number>, history?: ClickHistory) {
    const scored = []
    const eligible = posts.filter(post => !excludedPost(post, profile.excluded))
    const interest = history?.recent.length ? clickBonus(history, eligible) : undefined
    for (const post of eligible) {
        const tags = post.tags.map(normalize)
        const score = baseScore(post, now) + (bonuses.get(post.id) ?? 0) + (interest?.(post) ?? 0)
        scored.push({post, score, topic: tags[0] ?? ''})
    }
    scored.sort((a, b) => b.score - a.score || Date.parse(b.post.created) - Date.parse(a.post.created) || b.post.id - a.post.id)
    // Diversify close calls only. The unpicked suffix remains in score order.
    for (let i = 3; i < scored.length; i += 4) {
        const recent = new Set(scored.slice(i - 3, i).map(row => row.topic))
        for (let next = i; next < Math.min(i + 9, scored.length); next++) {
            const row = scored[next]
            if (scored[i].score - row.score > 0.08) break
            if (!row.topic || recent.has(row.topic)) continue
            if (next !== i) {
                promoted?.add(row.post.id)
                scored.splice(i, 0, scored.splice(next, 1)[0])
            }
            break
        }
    }
    return scored.map(row => row.post)
}

export interface FeedCursor { before: string | null; pending: ForumPost[]; skippedPages?: number }
export type FeedMode = 'recommended' | 'latest'

export interface TagSample { total: number; untagged: number; counts: Map<string, number> }

export function countPostTags(posts: ForumPost[]): TagSample {
    const counts = new Map<string, number>()
    let untagged = 0
    for (const post of posts) {
        const tags = postTopics(post)
        if (!tags.length) untagged++
        for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return {total: posts.length, untagged, counts}
}

export function topTags(samples: TagSample[]) {
    const counts = new Map<string, number>()
    let total = 0, untagged = 0
    for (const sample of samples) {
        total += sample.total
        untagged += sample.untagged
        for (const [tag, count] of sample.counts) counts.set(tag, (counts.get(tag) ?? 0) + count)
    }
    const rows = [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b, 'zh-CN')).slice(0, 10)
    return {total, untagged, rows}
}

export interface FeedDelivery {
    tags: TagSample
    candidates: number
    delivered: number
    fromSearch: number
    scored: number
    diversified: number
    elapsedMs: number
}

// The last reply can be deleted while the opening post is still readable.
export function deletedPost(post: ForumPost) {
    const marker = /已删除的帖子|(?:该|本|此)?(?:帖[子文]?|树洞|楼层|内容)(?:已被|已|被)(?:作者|用户|管理员|洞主|系统)?删除|^\s*[【\[(（]?\s*已删除\s*[】\])）.!。！]?\s*$/u
    return marker.test(post.first?.text ?? '') || post.tags.some(tag => marker.test(tag))
}

export async function loadFeedBatch(cursor: FeedCursor | null, mode: FeedMode, preferences: () => ForumPreferences,
                                    read: (before: string | null) => Promise<Result<ForumPage<ForumPost, string>>>,
                                    signal: AbortSignal, seen: ReadonlySet<number>,
                                    options?: {bonuses: Map<number, number>; history?: ClickHistory; section?: string; recalled?(): ForumPost[]; ready(before: string): boolean; recordDelivery?(batch: FeedDelivery): void}): Promise<Result<ForumPage<ForumPost, FeedCursor>>> {
    const startedAt = performance.now()
    const recommended = mode === 'recommended'
    const limit = recommended ? 20 : 30
    const pool = new Map((cursor?.pending ?? []).map(post => [post.id, post]))
    let before = cursor?.before ?? null
    let canRead = cursor === null || before !== null
    let pagesRead = 0
    const promoted = new Set<number>()
    const sort = () => {
        promoted.clear()
        const posts = [...pool.values()]
        return recommended ? rankPosts(posts, preferences(), Date.now(), options?.bonuses, promoted, options?.history) : posts
    }
    let ranked = sort()
    if (canRead && (!ranked.length || (before !== null && options?.ready(before) && ranked.length < limit))) {
        const started = Date.now()
        const maxPages = recommended ? 12 : 3
        for (let page = 0; page < maxPages; page++) {
            signal.throwIfAborted()
            const result = await read(before)
            signal.throwIfAborted()
            if (!result.ok) {
                if (!page || !pool.size || /登录|凭据|认证|无权/.test(result.error)) return result
                break
            }
            for (const post of result.data.items) {
                if (!(recommended && seen.has(post.id)) && !deletedPost(post)) pool.set(post.id, post)
            }
            pagesRead++
            canRead = result.data.next !== null && result.data.next !== before
            before = canRead ? result.data.next : null
            if (!canRead || Date.now() - started >= 3500 || (options && (!before || !options.ready(before)) &&
                !(options.section && pool.size === 0))) break
        }
        ranked = sort()

    }
    const extra = recommended ? (options?.recalled?.() ?? []).filter(p => !pool.has(p.id) && !seen.has(p.id) &&
        !excludedPost(p, preferences().excluded)).slice(-4) : []
    let combined = ranked
    if (extra.length) {
        promoted.clear()
        combined = rankPosts([...pool.values(), ...extra], preferences(), Date.now(), options?.bonuses, promoted, options?.history)
    }
    const items = combined.slice(0, limit)
    const delivered = new Set(items.map(p => p.id))
    // Retain unseen candidates, including those the user may opt back into later.
    const rankedIds = new Set(ranked.map(item => item.id))
    const pending = ranked.filter(post => !delivered.has(post.id)).concat([...pool.values()].filter(post => !rankedIds.has(post.id)).slice(-120)).slice(0, 120)
    // A stationary empty viewport must not keep crawling older pages indefinitely.
    const skippedPages = items.length ? 0 : (cursor?.skippedPages ?? 0) + pagesRead
    const next = (canRead && skippedPages < 100) || combined.length > limit ? {before, pending, skippedPages} : null
    if (recommended && !signal.aborted) options?.recordDelivery?.({
        tags: countPostTags(items),
        candidates: combined.length, delivered: items.length,
        fromSearch: extra.filter(p => delivered.has(p.id)).length,
        scored: items.filter(p => options.bonuses.has(p.id)).length,
        diversified: items.filter(p => promoted.has(p.id)).length,
        elapsedMs: Math.round(performance.now() - startedAt)
    })
    return {ok: true, data: {items, next}}
}
