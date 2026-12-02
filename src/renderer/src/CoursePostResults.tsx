import {useEffect, useRef, useState} from 'react'
import {type CampusPage, type CampusPost, type DiscussionPage, type DiscussionPost} from '../../shared/course-search'
import {type CourseQuery, HighlightedText, SourceError} from './CourseSearchPage'

export function CoursePostResults({query, intelligent, onSettings}: {query: CourseQuery; intelligent: boolean; onSettings: () => void}) {
    const api = window.courseSearch
    const [page, setPage] = useState<DiscussionPage | null>(null)
    const [posts, setPosts] = useState<DiscussionPost[]>([])
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [showUncertain, setShowUncertain] = useState(false)
    const [expanded, setExpanded] = useState<Set<number>>(new Set())
    const generation = useRef(0)
    const pending = useRef(false)

    async function load(cursor?: string, id = generation.current) {
        if (!api || pending.current) return
        pending.current = true; setBusy(true); setError('')
        try {
            const result = await api.discussions({...query, intelligent, ...(cursor ? {cursor} : {})})
            if (id !== generation.current) return
            if (result.ok) {
                setPage(result.data)
                if (result.data.mode === 'basic') setShowUncertain(true)
                setPosts(current => [...new Map([...(cursor ? current : []), ...result.data.results].map(post => [`${post.holeId}:${post.floorId}`, post])).values()])
            } else setError(result.error)
        } catch {if (id === generation.current) setError('无法读取相关讨论，请重试。')}
        finally {if (id === generation.current) {pending.current = false; setBusy(false)}}
    }
    useEffect(() => {
        const id = ++generation.current
        pending.current = false; void load(undefined, id)
        return () => {generation.current++; pending.current = false}
    }, [query.course, query.teacher, intelligent])
    const uncertain = posts.filter(post => post.relevance === 'uncertain').length
    const visible = posts.filter(post => showUncertain || post.relevance === 'relevant')
    const holes = [...visible.reduce((map, post) => {
        map.set(post.holeId, [...(map.get(post.holeId) ?? []), post])
        return map
    }, new Map<number, DiscussionPost[]>())]
    return <section className="course-panel" aria-label="旦挞相关讨论">
        <div className="course-section-heading"><h2>相关讨论</h2><span className="course-fine-print">{page?.mode === 'llm' ? `智能筛选 · ${posts.length - uncertain} 条相关` : page ? `关键词筛选 · ${posts.length} 条候选` : ''}</span></div>
        {page && <div className="course-discussion-status"><span className="course-fine-print">已筛选 {page.scanned} 条 · 排除 {page.excluded} 条</span>
            {uncertain > 0 && <label><input type="checkbox" checked={showUncertain} onChange={event => setShowUncertain(event.target.checked)}/>显示待核实（{uncertain}）</label>}
            <details><summary>检索范围</summary><p className="course-fine-print">{page.terms.join('、')} · 仅覆盖已读取结果</p></details>
        </div>}
        {page?.warnings.map(warning => <p className="course-fine-print" role="status" key={warning}>{warning}</p>)}
        {error && <SourceError message={error} retry={() => void load(page?.cursor ?? undefined)} onSettings={onSettings}/>}
        {busy && <p className="course-muted" role="status">{intelligent ? '正在检索并筛选讨论…' : '正在检索讨论…'}</p>}
        {!busy && !error && !visible.length && <p className="course-empty">暂未找到相关讨论{page?.cursor ? '，可继续检索' : ''}。</p>}
        {holes.map(([holeId, matches]) => <article className="course-evidence-card" key={holeId}>
            <div className="course-evidence-meta"><h3>#{holeId}</h3><span className="course-fine-print">{matches[0].timeCreated.slice(0, 10)}</span></div>
            {matches.map(post => <div className="course-post-floor" key={post.floorId}>
                {post.relevance === 'uncertain' && <span className="course-badge">关联待核实</span>}
                <p className="course-evidence-text"><HighlightedText text={post.content} words={[query.course, query.teacher]}/></p>
                {matches.length > 1 && <span className="course-fine-print">楼层 ID {post.floorId}</span>}
                {post.truncated && <p className="course-fine-print">正文已截断</p>}
            </div>)}
            <button type="button" className="course-text-button" aria-expanded={expanded.has(holeId)} aria-controls={`course-thread-${holeId}`} onClick={() => setExpanded(current => {
                const next = new Set(current)
                if (next.has(holeId)) next.delete(holeId); else next.add(holeId)
                return next
            })}>{expanded.has(holeId) ? '收起讨论' : '查看上下文'}</button>
            {expanded.has(holeId) && <ThreadDetails key={holeId} holeId={holeId} query={query} onSettings={onSettings}/>}
        </article>)}
        {page?.cursor && <button type="button" className="secondary-button course-load-more" disabled={busy} onClick={() => void load(page.cursor!)}>继续检索</button>}
    </section>
}

function ThreadDetails({holeId, query, onSettings}: {holeId: number; query: CourseQuery; onSettings: () => void}) {
    const api = window.courseSearch
    const [page, setPage] = useState<CampusPage | null>(null)
    const [posts, setPosts] = useState<CampusPost[]>([])
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(true)
    const generation = useRef(0)
    const pending = useRef(false)
    async function load(offset: number, id = generation.current) {
        if (!api || pending.current) return
        pending.current = true; setBusy(true); setError('')
        try {
            const result = await api.thread({holeId, offset})
            if (id !== generation.current) return
            if (result.ok) {
                setPage(result.data)
                setPosts(current => [...new Map([...(offset ? current : []), ...result.data.results].map(post => [post.floorId, post])).values()])
            } else setError(result.error)
        } catch {if (id === generation.current) setError('无法读取原帖讨论，请重试。')}
        finally {if (id === generation.current) {pending.current = false; setBusy(false)}}
    }
    useEffect(() => {
        const id = ++generation.current
        pending.current = false; void load(0, id)
        return () => {generation.current++; pending.current = false}
    }, [holeId])
    return <section className="course-thread" id={`course-thread-${holeId}`} aria-label={`树洞${holeId}原帖讨论`}>
        <h4>原帖讨论</h4>
        {page && <p className="course-fine-print">已读 {posts.length} 条 · 共 {page.thread?.reply ?? '未知'} 条回复</p>}
        {error && <SourceError message={error} retry={() => void load(page?.nextOffset ?? 0)} onSettings={onSettings}/>}
        {posts.map(post => <div key={post.floorId} className="course-post-floor"><span className="course-fine-print">楼层 ID {post.floorId} · {post.timeCreated.slice(0, 10)}</span><p className="course-evidence-text"><HighlightedText text={post.content} words={[query.course, query.teacher]}/></p>{post.truncated && <p className="course-fine-print">正文已截断</p>}</div>)}
        {busy && <p className="course-muted" role="status">正在读取讨论…</p>}
        {!busy && !error && !posts.length && <p className="course-muted">当前页没有可读楼层。</p>}
        {page?.nextOffset !== null && page?.nextOffset !== undefined && <button type="button" disabled={busy} className="secondary-button course-load-more" onClick={() => void load(page.nextOffset!)}>继续读取讨论</button>}
    </section>
}
