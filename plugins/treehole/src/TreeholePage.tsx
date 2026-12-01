import {storage as localStorage} from '../../shared/storage'
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {Result} from '../../../src/shared/accounts'
import type {ForumFloor, ForumPage, ForumPost} from '../../../src/shared/treehole'
import type {SectionChoice} from '../../../src/shared/treehole-sections'
import {TreeholeSections} from './TreeholeSections'
import {Icon} from '../../../src/renderer/src/Icon'
import {TreeholeBuffer} from './treehole-buffer'
import {TreeholeMonitor} from './TreeholeMonitor'
import {emptyHistory, readHistory} from './treehole-topics'
import {emptyPreferences, loadFeedBatch, readPreferences,
    type FeedCursor, type FeedMode, type ForumPreferences} from './treehole-recommendations'
import './styles/treehole.css'

function usePages<T extends {id: number}, C>(initial: C, fetchPage: (cursor: C, signal: AbortSignal) => Promise<Result<ForumPage<T, C>>>) {
    const [items, setItems] = useState<T[]>([])
    const [next, setNext] = useState<C | null>(null)
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const generation = useRef(0)
    const active = useRef<AbortController | null>(null)
    const failed = useRef({cursor: initial, append: false})
    const load = useCallback(async (cursor: C, append: boolean) => {
        if (append && active.current && !active.current.signal.aborted) return
        const request = ++generation.current
        active.current?.abort()
        const controller = new AbortController()
        active.current = controller
        setBusy(true)
        setError('')
        try {
            const result = await fetchPage(cursor, controller.signal)
            if (request !== generation.current) return
            if (!result.ok) throw new Error(result.error)
            setItems(previous => {
                if (!append) return result.data.items
                const seen = new Set(previous.map(item => item.id))
                return [...previous, ...result.data.items.filter(item => !seen.has(item.id))]
            })
            setNext(result.data.next)
        } catch (reason) {
            if (request !== generation.current) return
            failed.current = {cursor, append}
            setError(reason instanceof Error ? reason.message : '树洞加载失败。')
        } finally {
            if (request === generation.current) { active.current = null; setBusy(false) }
        }
    }, [fetchPage])
    useEffect(() => {
        setItems([])
        setNext(null)
        void load(initial, false)
        return () => { generation.current++; active.current?.abort() }
    }, [initial, load])
    return {items, busy, error, next, refresh: () => load(initial, false),
        more: () => next !== null && load(next, true), retry: () => load(failed.current.cursor, failed.current.append)}
}

function api() {
    if (!window.research?.posts || !window.research.searchCandidates) throw new Error('树洞服务未就绪，请重新启动 FduNav。')
    return window.research
}

function When({time}: {time: string}) {
    const date = new Date(time)
    if (!Number.isFinite(date.getTime())) return null
    const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000))
    const label = minutes < 1 ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' :
        minutes < 1440 ? Math.floor(minutes / 60) + ' 小时前' : date.toLocaleDateString('zh-CN')
    return <time dateTime={time} title={date.toLocaleString('zh-CN')}>{label}</time>
}

type RichPart = {kind: 'text'; value: string} | {kind: 'image'; src: string; alt: string}
const imageCache = new Map<string, Promise<string>>()

function safeImageUrl(value: string) {
    const input = value.trim().replace(/&amp;/g, '&')
    if (input.startsWith('data:image/')) return input
    try {
        const url = new URL(input, 'https://forum.fduhole.com')
        if (url.protocol === 'http:' && (url.hostname === 'forum.fduhole.com' || url.hostname.endsWith('.fduhole.com'))) url.protocol = 'https:'
        if (url.protocol !== 'https:' || !(url.hostname === 'forum.fduhole.com' || url.hostname.endsWith('.fduhole.com'))) return null
        return url.href
    } catch { return null }
}

function richParts(text: string) {
    const root = document.createElement('div')
    root.innerHTML = text
    const parts: RichPart[] = []
    const addText = (value: string) => {
        if (!value) return
        const pattern = /!\[([^\]]*)\]\((\S+?)(?:\s+["'][^)]*?["'])?\)/g
        let cursor = 0
        for (const match of value.matchAll(pattern)) {
            const start = match.index ?? 0
            if (start > cursor) parts.push({kind: 'text', value: value.slice(cursor, start)})
            const src = safeImageUrl(match[2])
            if (src) parts.push({kind: 'image', src, alt: match[1] || '表情包'})
            else parts.push({kind: 'text', value: match[0]})
            cursor = start + match[0].length
        }
        if (cursor < value.length) parts.push({kind: 'text', value: value.slice(cursor)})
    }
    const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) { addText(node.textContent ?? ''); return }
        if (!(node instanceof HTMLElement)) return
        if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return
        if (node.tagName === 'IMG') {
            const source = [
                node.getAttribute('data-original'), node.getAttribute('data-src'), node.getAttribute('data-lazy-src'),
                node.getAttribute('data-url'), node.getAttribute('src')
            ].map(value => value ? safeImageUrl(value) : null).find(Boolean)
            if (source) parts.push({kind: 'image', src: source, alt: node.getAttribute('alt') || '表情包'})
            return
        }
        if (node.tagName === 'BR') { parts.push({kind: 'text', value: '\n'}); return }
        for (const child of node.childNodes) walk(child)
        if (/^(P|DIV|LI|BLOCKQUOTE|TR|H[1-6])$/.test(node.tagName)) parts.push({kind: 'text', value: '\n'})
    }
    for (const child of root.childNodes) walk(child)
    while (parts.at(-1)?.kind === 'text') {
        const tail = parts.at(-1)
        if (!tail || tail.kind !== 'text' || tail.value) break
        parts.pop()
    }
    return parts
}

function loadTreeholeImage(source: string) {
    const cached = imageCache.get(source)
    if (cached) return cached
    const loading = api().image(source).then(result => {
        if (!result.ok) throw new Error(result.error)
        return result.data
    })
    imageCache.set(source, loading)
    return loading
}

function TreeholeImage({source, alt}: {source: string; alt: string}) {
    const [dataUrl, setDataUrl] = useState(source.startsWith('data:image/') ? source : '')
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        if (dataUrl) return
        let active = true
        void loadTreeholeImage(source).then(value => {
            if (active) setDataUrl(value)
        }).catch(() => {
            if (active) setFailed(true)
        })
        return () => { active = false }
    }, [dataUrl, source])
    if (failed) return <span className="hole-image-error" role="status">{alt}加载失败</span>
    if (!dataUrl) return <span className="hole-image-placeholder" role="status" aria-label="正在加载图片"/>
    return <img className="hole-inline-image" src={dataUrl} alt={alt} loading="lazy" decoding="async"
        onError={() => setFailed(true)}/>
}

function RichText({text}: {text: string}) {
    const parts = useMemo(() => richParts(text), [text])
    return <span className="hole-rich-text">{parts.map((part, index) => part.kind === 'image'
        ? <TreeholeImage key={index + ':' + part.src} source={part.src} alt={part.alt}/>
        : <span key={index}>{part.value}</span>)}</span>
}

function Tags({tags, selected = [], onTagClick}: {
    tags: string[]; selected?: string[]; onTagClick?: (tag: string) => void
}) {
    return <span className="hole-tags">{tags.map(tag => {
        const interested = selected.some(value => value.toLowerCase() === tag.toLowerCase())
        if (!onTagClick) return <span key={tag} data-tone={tag.codePointAt(0)! % 4}>{tag}</span>
        return <button type="button" key={tag} className={'hole-tag-button' + (interested ? ' is-interest' : '')} data-tone={tag.codePointAt(0)! % 4}
            aria-label={'查看包含标签' + tag + '的帖子'} title={interested ? '已喜欢，查看相关帖子' : '查看包含此标签的帖子'}
            onClick={event => { event.stopPropagation(); onTagClick(tag) }}>{tag}</button>
    })}</span>
}

function PageStatus({busy, error, empty, more, retry, load, onSettings}: {
    busy: boolean; error: string; empty: string; more: boolean; retry: () => void; load: () => void; onSettings: () => void
}) {
    const end = useRef<HTMLDivElement>(null)
    const latestLoad = useRef(load)
    latestLoad.current = load
    useEffect(() => {
        if (busy || error || !more || !end.current) return
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                observer.disconnect()
                latestLoad.current()
            }
        }, {root: end.current.closest('.hole-scroll'), rootMargin: '0px 0px 450px 0px'})
        observer.observe(end.current)
        return () => observer.disconnect()
    }, [busy, error, more, load])
    if (busy) return <p className="hole-status" role="status">正在加载…</p>
    if (error) return <div className="hole-status"><p role="alert">{error}</p>
        <button className="secondary-button" onClick={retry}>重试</button>{/登录|凭据|认证/.test(error) &&
            <button className="primary-button" onClick={onSettings}>前往旦挞设置</button>}</div>
    if (more) return <div ref={end} className="hole-status" aria-hidden="true"/>
    return empty ? <p className="hole-status">{empty}</p> : null
}

const authorName = (name: string) => name === '洞主' ? 'DZ' : name

function Thread({post, back, onSettings, selectedTags, onTagClick}: {
    post: ForumPost; back: () => void; onSettings: () => void
    selectedTags: string[]; onTagClick: (tag: string) => void
}) {
    const fetchFloors = useCallback((offset: number) => api().floors(post.id, offset), [post.id])
    const page = usePages<ForumFloor, number>(0, fetchFloors)
    const backButton = useRef<HTMLButtonElement>(null)
    useEffect(() => { backButton.current?.focus() }, [])
    return <section className="hole-pane" aria-label={'树洞帖子 #' + post.id} onKeyDown={event => {
        if (event.key === 'Escape') back()
    }}>
        <header className="hole-head"><button className="icon-button hole-back" ref={backButton} onClick={back} aria-label="返回树洞列表" title="返回列表"><Icon name="chevron"/></button>
            <h1>#{post.id}</h1></header>
        <div className="hole-scroll"><div className="hole-stream">
            <Tags tags={post.tags} selected={selectedTags} onTagClick={onTagClick}/>
            {page.items.map(floor => <article className="hole-card" key={floor.id}>
                <div className="hole-author">{post.first?.author === floor.author && authorName(floor.author) !== 'DZ' && <small>DZ</small>}{authorName(floor.author)}</div>
                {floor.quote && <blockquote><strong>{authorName(floor.quote.author)}</strong><span><RichText text={floor.quote.text}/></span></blockquote>}
                <p className="hole-text"><RichText text={floor.text}/></p>
                <footer className="hole-meta"><span>{floor.number > 0 && <b>{floor.number}F · </b>}##{floor.id}</span><When time={floor.created}/></footer>
            </article>)}
            <PageStatus {...page} empty={page.items.length ? '' : '暂无可显示的楼层'} more={page.next !== null}
                        load={page.more} onSettings={onSettings}/>
        </div></div>
    </section>
}

function TagResults({tag, profile, onPreference, onTagClick, onOpenPost, onBack, onSettings}: {
    tag: string; profile: ForumPreferences; onPreference: (field: 'tags' | 'excluded', tag: string, add: boolean) => void
    onTagClick: (tag: string) => void; onOpenPost: (post: ForumPost, target: HTMLElement) => void
    onBack: () => void; onSettings: () => void
}) {
    const query = tag.trim()
    const normalized = query.toLowerCase()
    const fetchPage = useCallback(async (offset: number, signal: AbortSignal): Promise<Result<ForumPage<ForumPost, number>>> => {
        const result = await api().searchCandidates(query, true, offset, null)
        signal.throwIfAborted()
        if (!result.ok) return result
        return {ok: true, data: {
            items: result.data.items.filter(post => post.tags.some(value => value.trim().toLowerCase() === normalized)),
            next: result.data.next
        }}
    }, [normalized, query])
    const page = usePages<ForumPost, number>(0, fetchPage)
    const interested = profile.tags.some(value => value.toLowerCase() === normalized)
    const excluded = profile.excluded.some(value => value.toLowerCase() === normalized)
    return <section className="hole-pane" aria-label={'包含标签' + query + '的帖子'}>
        <header className="hole-head hole-tag-results-head">
            <button className="icon-button hole-back" onClick={onBack} aria-label="返回树洞列表" title="返回列表"><Icon name="chevron"/></button>
            <div className="hole-tag-results-title"><h1>{query}</h1><span>标签相关帖子</span></div>
            <div className="hole-tag-actions" role="group" aria-label="标签偏好">
                <button className="hole-preference-button" aria-pressed={interested}
                    onClick={() => onPreference('tags', query, !interested)}>喜欢</button>
                <button className="hole-preference-button is-negative" aria-pressed={excluded}
                    onClick={() => onPreference('excluded', query, !excluded)}>不感兴趣</button>
            </div>
        </header>
        <div className="hole-scroll"><div className="hole-feed-layout">
            <div className="hole-feed-items">
                {page.items.map(post => <article key={post.id} className="hole-card hole-preview" role="button" tabIndex={0}
                    onClick={event => {
                        if ((event.target as Element).closest('.hole-tag-button')) return
                        onOpenPost(post, event.currentTarget)
                    }}
                    onKeyDown={event => {
                        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                            event.preventDefault()
                            onOpenPost(post, event.currentTarget)
                        }
                    }}>
                    <Tags tags={post.tags} selected={profile.tags} onTagClick={onTagClick}/>
                    <span className="hole-text"><RichText text={post.first?.text || '查看帖子'}/></span>
                    {post.last && post.last.id !== post.first?.id && <span className="hole-reply"><span>{authorName(post.last.author)} · <When time={post.last.created}/>回复</span><span><RichText text={post.last.text}/></span></span>}
                    <span className="hole-meta"><span>#{post.id}</span><When time={post.created}/>
                        <span className="hole-counts"><span title="浏览数" aria-label={post.views + ' 次浏览'}><Icon name="eye"/>{post.views}</span>
                            <span title="回复数" aria-label={post.replies + ' 条回复'}><Icon name="chat"/>{post.replies}</span></span></span>
                </article>)}
                <PageStatus {...page} empty={page.items.length ? '' : '没有找到包含此标签的帖子。'} more={page.next !== null}
                    load={page.more} onSettings={onSettings}/>
            </div>
        </div></div>
    </section>
}

export function TreeholePage({username, onSettings}: {username: string; onSettings: () => void}) {
    const [section, setSection] = useState<SectionChoice>()
    const [selected, setSelected] = useState<ForumPost | null>(null)
    const [tagQuery, setTagQuery] = useState<string | null>(null)
    const [mode, setMode] = useState<FeedMode>('recommended')
    const [showMonitor, setShowMonitor] = useState(false)
    const storageKey = 'fdunav:treehole:v1:' + username
    const [profile, setProfile] = useState(() => {
        try { return readPreferences(localStorage.getItem(storageKey)) } catch { return emptyPreferences() }
    })
    const currentProfile = useRef(profile)
    const historyKey = 'fdunav:treehole:clicks:v1:' + username
    const source = useMemo(() => {
        try { return new TreeholeBuffer(api, readHistory(localStorage.getItem(historyKey))) }
        catch { return new TreeholeBuffer(api, emptyHistory()) }
    }, [historyKey])
    const buffer = useMemo(() => section ? new TreeholeBuffer(api, source.history, section, source) : source, [section, source])
    const seen = useMemo(() => new Set<number>(), [buffer])
    const fetchBatch = useCallback(async (cursor: FeedCursor | null, signal: AbortSignal) => {
        if (mode === 'recommended') buffer.search(currentProfile.current)
        const result = await loadFeedBatch(cursor, mode, () => currentProfile.current, buffer.read, signal, seen, buffer)
        signal.throwIfAborted()
        if (mode === 'recommended' && result.ok) {
            for (const post of result.data.items) seen.add(post.id)
        }
        return result
    }, [mode, buffer, seen])
    const feed = usePages<ForumPost, FeedCursor | null>(null, fetchBatch)
    useEffect(() => {
        buffer.preferences(profile)
    }, [buffer, profile])
    useEffect(() => {
        if (feed.busy || feed.error || selected || !feed.next) return
        const controller = new AbortController()
        void buffer.warm(feed.next, mode, controller.signal).catch(() => {})
        return () => controller.abort()
    }, [feed.next, feed.error, feed.busy, buffer, mode, selected])
    const [storageError, setStorageError] = useState(false)
    function save(next: ForumPreferences) {
        currentProfile.current = next
        setProfile(next)
        try {
            localStorage.setItem(storageKey, JSON.stringify(next))
            setStorageError(false)
        } catch { setStorageError(true) }
    }
    function setTag(field: 'tags' | 'excluded', tag: string, add: boolean) {
        const other = field === 'tags' ? 'excluded' : 'tags'
        const remove = (tags: string[]) => tags.filter(item => item.toLowerCase() !== tag.toLowerCase())
        const selected = remove(profile[field])
        if (add) selected.push(tag)
        save({...profile, [field]: selected, [other]: add ? remove(profile[other]) : profile[other]})
    }
    const opener = useRef<HTMLElement | null>(null)
    const threadOrigin = useRef<string | null>(null)
    function openTag(tag: string) {
        threadOrigin.current = null
        opener.current = null
        setSelected(null)
        setTagQuery(tag)
    }
    function openPost(post: ForumPost, target: HTMLElement, origin: string | null = tagQuery) {
        threadOrigin.current = origin
        opener.current = target
        buffer.opened(post)
        const {recent, older, mass} = buffer.history
        try { localStorage.setItem(historyKey, JSON.stringify({recent, older, mass: [...mass]})) }
        catch { setStorageError(true) }
        setSelected(post)
    }
    return <div className="treehole">
        <section className="hole-pane" hidden={!!selected || !!tagQuery} aria-label="树洞列表">
            <header className="hole-head hole-feed-head"><h1>树洞</h1>
                <div className="hole-modes" role="group" aria-label="帖子排序">
                    <button aria-pressed={mode === 'recommended'} onClick={() => setMode('recommended')}>推荐</button>
                    <button aria-pressed={mode === 'latest'} onClick={() => setMode('latest')}>最新发布</button>
                </div>
                <button className="icon-button" title="推荐仪表盘" aria-label="推荐仪表盘" aria-pressed={showMonitor}
                        onClick={() => setShowMonitor(value => !value)}><Icon name="dashboard"/></button>
                <button className="icon-button" title="刷新帖子" aria-label="刷新帖子" disabled={feed.busy}
                        onClick={() => { buffer.refresh(); void feed.refresh() }}><Icon name="refresh"/></button></header>
            <TreeholeSections username={username} section={section} select={setSection}/>
            {showMonitor && <div className="hole-monitor-panel"><TreeholeMonitor buffer={buffer} recommended={mode === 'recommended'} profile={profile}
                cursor={feed.busy || feed.error ? null : feed.next} seen={seen}/></div>}
            <div key={section ?? 'all'} className="hole-scroll"><div className="hole-feed-layout">
                {storageError && <p className="hole-status" role="alert">偏好暂时仅在本次浏览生效。</p>}
                <div className="hole-feed-items">
                {feed.items.map(post => <article key={post.id} className="hole-card hole-preview" role="button" tabIndex={0}
                    onClick={event => {
                        if ((event.target as Element).closest('.hole-tag-button')) return
                        openPost(post, event.currentTarget)
                    }}
                    onKeyDown={event => {
                        if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                            event.preventDefault()
                            openPost(post, event.currentTarget)
                        }
                    }}>
                    <Tags tags={post.tags} selected={profile.tags} onTagClick={openTag}/>
                    <span className="hole-text"><RichText text={post.first?.text || '查看帖子'}/></span>
                    {post.last && post.last.id !== post.first?.id && <span className="hole-reply"><span>{authorName(post.last.author)} · <When time={post.last.created}/>回复</span><span><RichText text={post.last.text}/></span></span>}
                    <span className="hole-meta"><span>#{post.id}</span><When time={post.created}/>
                        <span className="hole-counts"><span title="浏览数" aria-label={post.views + ' 次浏览'}><Icon name="eye"/>{post.views}</span>
                            <span title="回复数" aria-label={post.replies + ' 条回复'}><Icon name="chat"/>{post.replies}</span></span></span>
                </article>)}
                <PageStatus {...feed} empty={feed.items.length ? '' : mode === 'recommended' ? '这批帖子没有符合当前偏好的内容。' : '暂无树洞帖子'} more={feed.next !== null}
                            load={feed.more} onSettings={onSettings}/>
                </div>
            </div></div>
        </section>
        {tagQuery && !selected && <TagResults key={tagQuery} tag={tagQuery} profile={profile} onPreference={setTag}
            onTagClick={openTag} onOpenPost={(post, target) => openPost(post, target, tagQuery)} onSettings={onSettings}
            onBack={() => {
                setTagQuery(null)
                requestAnimationFrame(() => opener.current?.focus({preventScroll: true}))
            }}/>} 
        {selected && <Thread key={selected.id} post={selected} selectedTags={profile.tags}
            onTagClick={openTag} onSettings={onSettings} back={() => {
            setSelected(null)
            if (threadOrigin.current === null) setTagQuery(null)
            requestAnimationFrame(() => opener.current?.focus({preventScroll: true}))
        }}/>}
    </div>
}
