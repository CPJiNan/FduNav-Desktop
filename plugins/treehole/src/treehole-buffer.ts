import type {ResearchAPI} from '../../../src/shared/research'
import type {ForumPost} from '../../../src/shared/treehole'
import {inTreeholeSection, isCustomSection, normalizeSectionName, type SectionChoice} from '../../../src/shared/treehole-sections'
import {emptyHistory, type ClickHistory, recordClick} from './treehole-topics'
import {baseScore, deletedPost, excludedPost, loadFeedBatch, type ForumPreferences, type FeedCursor, type FeedMode, type FeedDelivery} from './treehole-recommendations'

interface Monitor {
    error?: string
    status: 'idle' | 'scoring' | 'ready' | 'error'
    candidates: number
    inference: {runs: number; hits: number; bodies: number; scored: number; ms: number} | null
    batches: FeedDelivery[]
}
const initialMonitor = (): Monitor => ({status: 'idle', candidates: 0, inference: null, batches: []})
const sectionQueries = {romance: '恋爱', exams: '期末', courses: '选课', fitness: '体测', attendance: '代课', materials: '资料'}

function candidate(post: ForumPost) {
    const body = post.first?.text.trim() ?? ''
    return {id: post.id, body: /^已折叠[：:]|^该楼层已删除$/.test(body) ? '' : body,
        tags: [...new Set(post.tags.map(t => t.trim().toLowerCase()).filter(t => t && t.length <= 128))]}
}

export class TreeholeBuffer {
    constructor(private api: () => ResearchAPI, readonly history: ClickHistory = emptyHistory(),
                readonly section?: SectionChoice, private source?: TreeholeBuffer) {}
    private pages = new Map<string | null, ReturnType<ResearchAPI['posts']>>()
    private settled = new Set<string | null>()
    private profile: ForumPreferences = {tags: [], excluded: []}
    private pool: ForumPost[] = []
    private revision = 0
    private working = false
    private searchState = this.newSearch('')
    private newSearch(key: string) {
        return {key, busy: false, turn: 0, cutoff: Math.floor(Date.now()/1000) - 90 * 86400,
            offsets: new Map<number, number | null>(), posts: new Map<number, ForumPost>()}
    }
    private searchTerms(profile: ForumPreferences) {
        return this.section ? [isCustomSection(this.section) ? this.section.slice(7) : sectionQueries[this.section]] :
            [...new Set([...profile.tags, ...this.history.recent.slice(-1).flat()])].slice(0, 6)
    }
    search(profile: ForumPreferences) {
        const api = this.api()
        if (!api.searchCandidates) return
        const queries = this.searchTerms(profile)
        const key = JSON.stringify([queries, profile.excluded])
        if (key !== this.searchState.key) this.searchState = this.newSearch(key)
        const state = this.searchState
        if (!queries.length || state.busy) return
        const slots = queries.length * 2
        let slot = state.turn % slots
        for (let i = 0; i < slots && state.offsets.get(slot) === null; i++) slot = (slot + 1) % slots
        if (state.offsets.get(slot) === null) return
        state.turn = slot + 1
        const accurate = slot % 2 === 0
        const archive = !accurate && this.section !== 'attendance' && this.section !== 'romance'
        state.busy = true
        void (async () => {
            try {
                const result = await api.searchCandidates(queries[Math.floor(slot / 2)], accurate, state.offsets.get(slot) ?? 0,
                    archive ? state.cutoff : null)
                if (!result.ok || state !== this.searchState) return
                const readable = result.data.items.filter(p => !deletedPost(p) && !excludedPost(p, profile.excluded))
                const items = this.section ? await this.sectionPosts(readable, this.section) : readable
                if (state !== this.searchState) return
                state.offsets.set(slot, result.data.next)
                for (const post of items) state.posts.set(post.id, post)
                while (state.posts.size > 32) state.posts.delete(state.posts.keys().next().value!)
                this.publish({})
            } catch { /* Optional retrieval: the chronological source remains available. */ }
            finally { state.busy = false }
        })()
    }
    recalled = () => [...this.searchState.posts.values()]
    readonly bonuses = new Map<number, number>()
    private monitor = initialMonitor()
    private listeners = new Set<() => void>()
    snapshot = () => this.monitor
    subscribe = (listener: () => void) => {
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
    }
    private publish(update: Partial<Monitor>) {
        this.monitor = {...this.monitor, ...update}
        for (const listener of this.listeners) listener()
    }
    recordDelivery(batch: FeedDelivery) {
        this.publish({batches: [...this.monitor.batches.slice(-11), batch]})
    }

    opened(post: ForumPost) {
        recordClick(this.history, post)
        this.publish({})
    }

    ready(before: string) { return this.settled.has(before) }
    async preview(cursor: FeedCursor, profile: ForumPreferences, seen: ReadonlySet<number>, signal: AbortSignal) {
        const cachedPage = (before: string | null): ReturnType<ResearchAPI['posts']> =>
            (this.settled.has(before) && this.pages.get(before)) || Promise.resolve({ok: true, data: {items: [], next: null}})
        const result = await loadFeedBatch(cursor, 'recommended', () => profile, cachedPage, signal, seen,
            {bonuses: this.bonuses, history: this.history, section: this.section, recalled: this.recalled, ready: before => this.ready(before)})
        return result.ok ? result.data.items : []
    }
    refresh() { this.searchState = this.newSearch(''); this.source?.refresh(); this.pages.clear(); this.settled.clear(); this.offer([]); this.bonuses.clear(); this.publish(initialMonitor()) }

    preferences(next: ForumPreferences) {
        if (this.searchState.key !== JSON.stringify([this.searchTerms(next), next.excluded])) this.searchState = this.newSearch('')
        this.profile = next
        this.bonuses.clear()
        this.publish({status: 'idle', inference: null, candidates: 0})
        this.offer(this.pool)
    }

    private offer(posts: ForumPost[]) {
        this.pool = posts
        this.revision++
        if (!this.working && posts.length && this.profile.tags.length) void this.updateScores()
    }

    private async updateScores() {
        this.working = true
        try {
            let revision: number
            do {
                revision = this.revision
                const profile = this.profile
                const now = Date.now()
                const unique = new Map(this.pool.map(post => [post.id, post]))
                const candidates = [...unique.values()].filter(p => !deletedPost(p) && !excludedPost(p, profile.excluded))
                    .map(post => ({post, base: baseScore(post, now)})).sort((a,b) => b.base - a.base || b.post.id - a.post.id)
                    .slice(0, 240).map(({post}) => candidate(post))
                if (!candidates.length || !profile.tags.length) {
                    this.publish({status: 'idle', inference: null, candidates: 0})
                    continue
                }
                this.publish({status: 'scoring', candidates: candidates.length, inference: null})
                const start = performance.now()
                try {
                    const api = this.api()
                    if (typeof api.scorePosts !== 'function') throw new Error('当前桌面窗口未加载评分接口，请从托盘退出 FduNav 后重新启动。')
                    const result = await api.scorePosts(candidates, profile.tags.map(t => t.trim().toLowerCase()))
                    if (revision !== this.revision) continue
                    if (!result.ok) { this.publish({status: 'error', error: result.error}); continue }
                    const {scores, bodyRuns, cachedBodies, uniqueBodies} = result.data
                    this.bonuses.clear()
                    for (const [id, score] of scores) this.bonuses.set(id, score)
                    this.publish({status: 'ready', inference: {runs: bodyRuns, hits: cachedBodies,
                        bodies: uniqueBodies, scored: scores.length, ms: Math.round(performance.now() - start)}})
                } catch (error) {
                    if (revision === this.revision) this.publish({status: 'error', error: error instanceof Error ? error.message : '无法调用本地评分服务。'})
                }
            } while (revision !== this.revision)
        } finally { this.working = false }
    }

    private async sectionPosts(posts: ForumPost[], section: SectionChoice) {
        if (!isCustomSection(section)) return posts.filter(post => inTreeholeSection(post, section))
        const name = normalizeSectionName(section.slice('custom:'.length))
        const matches = new Set<number>()
        const remaining = []
        for (const post of posts) {
            if (deletedPost(post)) continue
            const row = candidate(post)
            if (normalizeSectionName(row.body).includes(name) || row.tags.some(t => normalizeSectionName(t).includes(name))) matches.add(post.id)
            else if (row.body || row.tags.length) remaining.push(row)
        }
        if (remaining.length) {
            const result = await this.api().scorePosts(remaining, [name])
            if (!result.ok) throw new Error(result.error)
            // Existing BGE bonus is 0.55 * clamp((cosine - 0.40) / 0.40). Admit cosine >= 0.55.
            for (const [id, score] of result.data.scores) if (score >= 0.20625) matches.add(id)
        }
        return posts.filter(post => matches.has(post.id))
    }

    read = (before: string | null): ReturnType<ResearchAPI['posts']> => {
        const cached = this.pages.get(before)
        if (cached) return cached
        const page = this.source ? this.source.read(before) : this.api().posts(before)
        const section = this.section
        const request = section ? page.then(async result => result.ok ? {ok: true as const, data: {
            items: await this.sectionPosts(result.data.items, section), next: result.data.next
        }} : result) : page
        this.pages.set(before, request)
        if (this.pages.size > 100) {
            const oldest = this.pages.keys().next().value!
            this.pages.delete(oldest)
            this.settled.delete(oldest)
        }
        const forget = () => { if (this.pages.get(before) === request) this.pages.delete(before) }
        void request.then(result => {
            if (this.pages.get(before) !== request) return
            if (!result.ok) { forget(); return }
            this.settled.add(before)
            if (this.listeners.size) this.publish({})
        }, forget)
        return request
    }

    async warm(cursor: FeedCursor, mode: FeedMode, signal: AbortSignal) {
        let before = cursor.before
        const pages = mode === 'recommended' && !this.searchState.posts.size ? 12 : 3
        const pool = [...cursor.pending, ...(mode === 'recommended' ? this.recalled() : [])]
        let offered = false
        for (let index = 0; before && index < pages && !signal.aborted; index++) {
            const result = await this.read(before)
            if (!result.ok || signal.aborted) break
            pool.push(...result.data.items)
            if (mode === 'recommended' && !offered && pool.length >= 60) {
                this.offer(pool.slice())
                offered = true
            }
            if (result.data.next === before) break
            before = result.data.next
        }
        if (mode === 'recommended' && !offered && !signal.aborted) this.offer(pool)
    }
}
