import {useEffect, useRef, useState} from 'react'
import type {CourseGroupSummary, CourseReviewItem, CourseReviewPage} from '../../shared/course-planning'
import {reviewStatistics} from '../../shared/course-search'
import {type CourseQuery, HighlightedText, SourceError} from './CourseSearchPage'

export function CourseReviewResults({query, onSettings}: {query: CourseQuery; onSettings: () => void}) {
    const api = window.courseSearch
    const [groups, setGroups] = useState<CourseGroupSummary[]>([])
    const [selected, setSelected] = useState<CourseGroupSummary | null>(null)
    const [nextPage, setNextPage] = useState<number | null>(1)
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const generation = useRef(0)
    const pending = useRef(false)
    async function search(page: number, id = generation.current) {
        if (!api || pending.current) return
        pending.current = true; setBusy(true); setError('')
        try {
            const result = await api.groups({query: query.course, page})
            if (generation.current !== id) return
            if (!result.ok) {setError(result.error); return}
            const data = result.data
            setGroups(current => [...new Map([...(page === 1 ? [] : current), ...data.results].map(group => [group.id, group])).values()])
            setNextPage(data.nextPage)
            if (page === 1) {
                const exact = data.results.filter(group => group.code?.toLocaleLowerCase() === query.course.toLocaleLowerCase() || group.name === query.course)
                if (exact.length === 1) setSelected(exact[0])
                else if (data.results.length === 1) setSelected(data.results[0])
            }
        } catch {if (generation.current === id) setError('无法检索旦挞课评，请重试。')}
        finally {if (generation.current === id) {pending.current = false; setBusy(false)}}
    }
    useEffect(() => {
        const id = ++generation.current
        pending.current = false
        void search(1, id)
        return () => {generation.current++; pending.current = false}
    }, [query.course])
    return <section className="course-panel" aria-label="旦挞课评">
        <div className="course-section-heading"><h2>课评</h2><span className="course-fine-print">{groups.length} 个课程组</span></div>
        {error && <SourceError message={error} retry={() => void search(nextPage ?? 1)} onSettings={onSettings}/>}
        {busy && <p className="course-muted" role="status">正在检索课程组…</p>}
        <div className="course-group-list">{groups.map(group => <button type="button" aria-pressed={selected?.id === group.id} key={group.id} className="course-group" onClick={() => setSelected(group)}>
            <span className="course-group-title">{group.name}<span className="course-badge">{group.reviewCount === null ? '评价数未知' : `${group.reviewCount} 条课评`}</span></span>
            <span>{group.code ?? '代码未提供'} · {group.department ?? '院系未提供'}{group.credits && ` · ${group.credits} 学分`}</span>
            <span>{group.teachers.join('、') || '教师未提供'}{group.courseCount && group.courseCount > group.teachers.length ? ' 等' : ''}</span>
        </button>)}</div>
        {nextPage !== null && groups.length > 0 && <button type="button" className="secondary-button course-load-more" disabled={busy} onClick={() => void search(nextPage)}>更多课程组</button>}
        {!busy && !error && !groups.length && <p className="course-empty">暂无匹配课程组。</p>}
        {selected && <ReviewDetails key={`${selected.id}:${query.teacher}`} group={selected} initialTeacher={query.teacher} onSettings={onSettings}/>}
    </section>
}

function ReviewDetails({group, initialTeacher, onSettings}: {group: CourseGroupSummary; initialTeacher: string; onSettings: () => void}) {
    const api = window.courseSearch
    const [page, setPage] = useState<CourseReviewPage | null>(null)
    const [reviews, setReviews] = useState<CourseReviewItem[]>([])
    const [teacher, setTeacher] = useState(initialTeacher)
    const [term, setTerm] = useState('')
    const [sort, setSort] = useState('recent')
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const generation = useRef(0)
    const pending = useRef(false)
    async function read(offset: number, id = generation.current) {
        if (!api || pending.current) return
        pending.current = true; setBusy(true); setError('')
        try {
            const result = await api.reviews({groupId: group.id, offset, teacher})
            if (generation.current !== id) return
            if (!result.ok) {setError(result.error); return}
            setPage(result.data)
            setReviews(current => [...new Map([...(offset ? current : []), ...result.data.results].map(review => [review.reviewId, review])).values()])
        } catch {if (generation.current === id) setError('无法读取课评，请重试。')}
        finally {if (generation.current === id) {pending.current = false; setBusy(false)}}
    }
    useEffect(() => {
        const id = ++generation.current
        pending.current = false; setReviews([]); setPage(null); setTerm('')
        void read(0, id)
        return () => {generation.current++; pending.current = false}
    }, [teacher])
    const terms = [...new Set(reviews.map(review => review.term).filter(Boolean))].sort().reverse()
    const teachers = [...new Set([initialTeacher, ...(page?.availableTeachers ?? group.teachers)])].filter(Boolean)
    const visible = reviews.filter(review => !term || review.term === term).sort((a, b) => sort === 'helpful' ? b.helpful - a.helpful || b.reviewId - a.reviewId : (b.timeCreated ?? '').localeCompare(a.timeCreated ?? '') || b.reviewId - a.reviewId)
    const stats = reviewStatistics(visible)
    return <div className="course-review-details" aria-label={`${group.name}课评详情`}>
        <div className="course-section-heading"><h3>{group.name}</h3><span className="course-muted">{group.code}</span></div>
        <div className="course-detail-filters"><label>教师<select value={teacher} onChange={event => setTeacher(event.target.value)}><option value="">全部教师</option>{teachers.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>学期<select value={term} onChange={event => setTerm(event.target.value)}><option value="">全部已读取学期</option>{terms.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>排序<select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">最新优先</option><option value="helpful">有帮助优先（已读取）</option></select></label></div>
        {error && <SourceError message={error} retry={() => void read(page?.nextOffset ?? 0)} onSettings={onSettings}/>}
        {page && <>
            <p className="course-fine-print course-sample-note">已读 {reviews.length} / {page.totalCount} 条 · 当前展示 {visible.length} 条</p>
            {stats[0].count > 0 && <div className="course-rating-summary"><div><strong>{stats[0].average!.toFixed(1)}<small> / 5</small></strong><span>总体 · {stats[0].count} 条有效评分</span></div><div className="course-rating-bars">{[5, 4, 3, 2, 1].map(value => <div key={value}><span>{value} 分</span><progress max={stats[0].count} value={stats[0].buckets[value - 1]} aria-label={`${value} 分：${stats[0].buckets[value - 1]} 条`}/><span>{stats[0].buckets[value - 1]}</span></div>)}</div></div>}
            <div className="course-dimension-grid">{stats.slice(1).map((stat, index) => <div key={stat.label}><span>{stat.label}</span><strong>{stat.average?.toFixed(1) ?? '—'}<small> / 5</small></strong><span>{['越高越容易', '越高工作量越小', '越高越宽松'][index]} · {stat.count} 条</span></div>)}</div>
            <p className="course-fine-print">统计基于当前样本</p>
            {visible.map(review => <article className="course-evidence-card" key={review.reviewId}>
                <div className="course-evidence-meta"><strong>{review.teachers || '教师未提供'}</strong><span>{review.term || '学期未提供'}</span></div>
                <p className="course-fine-print">#{review.reviewId}{review.timeCreated && ` · ${review.timeCreated.slice(0, 10)}`}</p>
                {review.rank && <p className="course-review-rank">{review.rank}</p>}
                {review.title && <h4>{review.title}</h4>}<p className="course-evidence-text"><HighlightedText text={review.content} words={[teacher]}/></p>
                <span className="course-fine-print">{review.helpful} 人觉得有帮助{review.redacted && ' · 已隐藏联系方式'}{review.truncated && ' · 正文已截断'}</span>
            </article>)}
            {!visible.length && !busy && <p className="course-empty">暂无符合筛选的课评。</p>}
            {page.nextOffset !== null && <button type="button" className="secondary-button course-load-more" disabled={busy} onClick={() => void read(page.nextOffset!)}>继续读取课评</button>}
        </>}
        {busy && <p className="course-muted" role="status">正在读取课评…</p>}
    </div>
}
