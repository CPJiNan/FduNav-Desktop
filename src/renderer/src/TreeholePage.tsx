import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {Result} from '../../shared/accounts'
import type {ForumFloor, ForumPage, ForumPost} from '../../shared/treehole'
import type {SectionChoice} from '../../shared/treehole-sections'
import {TreeholeSections} from './TreeholeSections'
import {Icon} from './Icon'
import {TreeholeBuffer} from './treehole-buffer'
import {TreeholeMonitor} from './TreeholeMonitor'
import {emptyHistory, readHistory} from './treehole-topics'
import {emptyPreferences, loadFeedBatch, readPreferences, suggestedInterests,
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
    if (!window.research?.posts) throw new Error('树洞服务未就绪，请重新启动 FduNav。')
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

function Tags({tags}: {tags: string[]}) {
    return <span className="hole-tags">{tags.map(tag => <span key={tag} data-tone={tag.codePointAt(0)! % 4}>{tag}</span>)}</span>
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

function Thread({post, back, onSettings}: {post: ForumPost; back: () => void; onSettings: () => void}) {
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
            <Tags tags={post.tags}/>
            {page.items.map(floor => <article className="hole-card" key={floor.id}>
                <div className="hole-author">{post.first?.author === floor.author && authorName(floor.author) !== 'DZ' && <small>DZ</small>}{authorName(floor.author)}</div>
                {floor.quote && <blockquote><strong>{authorName(floor.quote.author)}</strong><span>{floor.quote.text}</span></blockquote>}
                <p className="hole-text">{floor.text}</p>
                <footer className="hole-meta"><span>{floor.number > 0 && <b>{floor.number}F · </b>}##{floor.id}</span><When time={floor.created}/></footer>
            </article>)}
            <PageStatus {...page} empty={page.items.length ? '' : '暂无可显示的楼层'} more={page.next !== null}
                        load={page.more} onSettings={onSettings}/>
        </div></div>
    </section>
}

function TagPicker({negative, options, selected, onChange}: {
    negative?: boolean; options: string[]; selected: string[]; onChange: (tag: string, add: boolean) => void
}) {
    const [draft, setDraft] = useState('')
    const label = negative ? '不感兴趣' : '兴趣标签'
    return <section className={negative ? 'hole-excluded' : ''} aria-label={label}>
        <h2><Icon name={negative ? 'minimize' : 'tag'}/>{label}</h2>
        <form onSubmit={event => {
            event.preventDefault()
            const tag = draft.trim()
            if (!tag) return
            onChange(tag, true)
            setDraft('')
        }}>
            <input aria-label={'自定义' + label} placeholder={negative ? '添加不感兴趣的标签' : '添加兴趣标签'} value={draft}
                   maxLength={40} onChange={event => setDraft(event.target.value)}/>
            <button type="submit" disabled={!draft.trim()} aria-label={'添加' + label}><Icon name="plus"/></button>
        </form>
        <div className="hole-options">{options.map(tag => {
            const checked = selected.some(item => item.toLowerCase() === tag.toLowerCase())
            return <button key={tag} aria-pressed={checked} onClick={() => onChange(tag, !checked)}>{tag}</button>
        })}</div>
    </section>
}

export function TreeholePage({username, onSettings}: {username: string; onSettings: () => void}) {
    const [section, setSection] = useState<SectionChoice>()
    const [selected, setSelected] = useState<ForumPost | null>(null)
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
    const tags = useMemo(() => {
        const counts = new Map<string, number>()
        for (const post of feed.items) for (const tag of post.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
        const popular = [...counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag)
        return [...new Set([...profile.tags, ...profile.excluded, ...popular.slice(0, 12), ...suggestedInterests])]
    }, [feed.items, profile.tags, profile.excluded])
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
    const opener = useRef<HTMLButtonElement | null>(null)
    return <div className="treehole">
        <section className="hole-pane" hidden={!!selected} aria-label="树洞列表">
            <header className="hole-head hole-feed-head"><h1>树洞</h1>
                <div className="hole-modes" role="group" aria-label="帖子排序">
                    <button aria-pressed={mode === 'recommended'} onClick={() => setMode('recommended')}>推荐</button>
                    <button aria-pressed={mode === 'latest'} onClick={() => setMode('latest')}>最新发布</button>
                </div>
                <button className="icon-button" title="刷新帖子" aria-label="刷新帖子" disabled={feed.busy}
                        onClick={() => { buffer.refresh(); void feed.refresh() }}><Icon name="refresh"/></button></header>
            <TreeholeSections username={username} section={section} select={setSection}/>
            <div key={section ?? 'all'} className="hole-scroll"><div className="hole-feed-layout">
                <aside className="hole-interests" aria-label="兴趣偏好">
                    <div className="hole-tools" role="group" aria-label="树洞开发与偏好">
                        <button aria-pressed={!showMonitor} onClick={() => setShowMonitor(false)}><Icon name="tag"/>标签</button>
                        <button aria-pressed={showMonitor} onClick={() => setShowMonitor(true)}><Icon name="dashboard"/>仪表盘</button>
                    </div>
                    {showMonitor ? <TreeholeMonitor buffer={buffer} recommended={mode === 'recommended'} profile={profile}
                        cursor={feed.busy || feed.error ? null : feed.next} seen={seen}/> : <>
                    <TagPicker options={tags} selected={profile.tags} onChange={(tag, add) => setTag('tags', tag, add)}/>
                    <TagPicker negative options={tags.filter(tag => !profile.tags.some(value => value.toLowerCase() === tag.toLowerCase()))} selected={profile.excluded} onChange={(tag, add) => setTag('excluded', tag, add)}/>
                    {storageError && <p role="alert">偏好暂时仅在本次浏览生效。</p>}
                    </>}
                </aside>
                <div className="hole-feed-items">
                {feed.items.map(post => <button key={post.id} className="hole-card hole-preview" onClick={event => {
                    opener.current = event.currentTarget
                    buffer.opened(post)
                    const {recent, older, mass} = buffer.history
                    try { localStorage.setItem(historyKey, JSON.stringify({recent, older, mass: [...mass]})) }
                    catch { setStorageError(true) }
                    setSelected(post)
                }}>
                    <Tags tags={post.tags}/>
                    <span className="hole-text">{post.first?.text || '查看帖子'}</span>
                    {post.last && post.last.id !== post.first?.id && <span className="hole-reply"><span>{authorName(post.last.author)} · <When time={post.last.created}/>回复</span><span>{post.last.text}</span></span>}
                    <span className="hole-meta"><span>#{post.id}</span><When time={post.created}/>
                        <span className="hole-counts"><span title="浏览数" aria-label={post.views + ' 次浏览'}><Icon name="eye"/>{post.views}</span>
                            <span title="回复数" aria-label={post.replies + ' 条回复'}><Icon name="chat"/>{post.replies}</span></span></span>
                </button>)}
                <PageStatus {...feed} empty={feed.items.length ? '' : mode === 'recommended' ? '这批帖子没有符合当前偏好的内容。' : '暂无树洞帖子'} more={feed.next !== null}
                            load={feed.more} onSettings={onSettings}/>
                </div>
            </div></div>
        </section>
        {selected && <Thread key={selected.id} post={selected} onSettings={onSettings} back={() => {
            setSelected(null)
            requestAnimationFrame(() => opener.current?.focus({preventScroll: true}))
        }}/>}
    </div>
}
