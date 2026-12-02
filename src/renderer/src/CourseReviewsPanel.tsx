import {useEffect, useRef, useState} from 'react'
import type {CourseGroupSummary, CourseReviewItem, CourseReviewPage, PlanCourse} from '../../shared/course-planning'
import {Icon} from './Icon'

export function CourseReviewsPanel({course, onSettings}: {course: PlanCourse; onSettings: () => void}) {
    const api = window.coursePlanning
    const [query, setQuery] = useState(course.code)
    const [groups, setGroups] = useState<CourseGroupSummary[] | null>(null)
    const [page, setPage] = useState<CourseReviewPage | null>(null)
    const [reviews, setReviews] = useState<CourseReviewItem[]>([])
    const [teacher, setTeacher] = useState('')
    const [term, setTerm] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [searched, setSearched] = useState('')
    const request = useRef(0)

    async function search(text: string) {
        if (!api || !text.trim()) return
        const id = ++request.current
        setBusy(true); setError(''); setPage(null); setReviews([]); setGroups(null)
        setTeacher(''); setTerm(''); setSearched(text.trim())
        try {
            const result = await api.searchReviews(text.trim())
            if (id !== request.current) return
            if (result.ok) setGroups(result.data.results)
            else setError(result.error)
        } catch {if (id === request.current) setError('无法搜索旦挞课评，请稍后重试。')}
        finally {if (id === request.current) setBusy(false)}
    }
    useEffect(() => {
        void search(course.code)
        return () => {request.current++}
    }, [course.code])

    async function read(group: CourseGroupSummary, offset = 0) {
        if (!api) return
        const id = ++request.current
        setBusy(true); setError('')
        if (!offset) {setPage(null); setReviews([]); setTeacher(''); setTerm('')}
        try {
            const result = await api.readReviews({groupId: group.id, offset})
            if (id !== request.current) return
            if (result.ok) {
                setPage(result.data)
                setReviews(current => {
                    const items = new Map((offset ? current : []).map(review => [review.reviewId, review]))
                    for (const review of result.data.results) items.set(review.reviewId, review)
                    return [...items.values()]
                })
            } else setError(result.error)
        } catch {if (id === request.current) setError('无法读取课评，请重试。')}
        finally {if (id === request.current) setBusy(false)}
    }
    const visible = reviews.filter(review => (!teacher || review.teachers === teacher) && (!term || review.term === term))
    const rated = visible.filter(review => /^总体 .+（[1-5]\/5）/.test(review.rank))
    const positive = rated.filter(review => /^总体 (特别好评|好评)/.test(review.rank)).length
    const teachers = [...new Set(reviews.map(review => review.teachers).filter(Boolean))]
    const terms = [...new Set(reviews.map(review => review.term).filter(Boolean))].sort().reverse()

    return <section className="planning-panel planning-reviews" aria-label={`${course.name}的旦挞课评`}>
        <div className="planning-section-heading"><div><span className="planning-eyebrow">旦挞课评</span><h2>{course.name}</h2></div><Icon name="cup"/></div>
        <p className="planning-muted">{course.code} · {course.credits ?? '学分待核实'}{course.credits !== null && ' 学分'}</p>
        <form className="planning-review-search" onSubmit={event => {event.preventDefault(); void search(query)}}>
            <input aria-label="搜索旦挞课程名称或代码" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="课程名称或代码"/>
            <button className="secondary-button" disabled={busy || !query.trim() || !api}><Icon name="search"/>搜索</button>
        </form>
        {query === course.code && <button type="button" className="planning-text-button" disabled={busy || !api}
            onClick={() => {setQuery(course.name); void search(course.name)}}>改用课程名称搜索</button>}
        {error && <div className="planning-error" role="alert"><p>{error}</p><button type="button" className="planning-text-button" onClick={onSettings}>打开旦挞设置</button></div>}
        {busy && <p role="status" className="planning-muted">正在读取旦挞课评…</p>}
        {groups && !page && <>
            <p className="planning-muted">按“{searched}”找到 {groups.length} 个课程组，请核对课程代码、院系和教师。</p>
            <div className="planning-review-groups">{groups.map(group => <button type="button" className="planning-review-group" key={group.id} disabled={busy} onClick={() => void read(group)}>
                <strong>{group.name}</strong><span>{group.code ?? '未提供代码'} · {group.department ?? '院系未提供'}</span>
                <span>{group.teachers.join('、') || '教师未提供'}</span><span>{group.reviewCount === null ? '评价数未知' : `${group.reviewCount} 条课评`}</span>
            </button>)}</div>
            {!groups.length && <p className="planning-empty">暂未找到相关课评，可以改用课程名称搜索。</p>}
        </>}
        {page && <>
            <div className="planning-review-context"><strong>{page.group.name}</strong><span>{page.group.code ?? '未提供代码'} · {page.group.department ?? '院系未提供'}</span>
                <button type="button" className="planning-text-button" disabled={busy} onClick={() => {request.current++; setPage(null); setReviews([])}}>返回课程组</button></div>
            <p className="planning-muted">已读取 {reviews.length} 条；服务返回可读评价 {page.totalCount} 条，课程组标注 {page.group.reviewCount ?? '未知'} 条。统计仅针对已读取样本。</p>
            <div className="planning-review-filters">
                <select aria-label="筛选已读取课评的教师" value={teacher} onChange={event => setTeacher(event.target.value)}><option value="">所有教师（已读取）</option>{teachers.map(value => <option key={value}>{value}</option>)}</select>
                <select aria-label="筛选已读取课评的学期" value={term} onChange={event => setTerm(event.target.value)}><option value="">所有学期（已读取）</option>{terms.map(value => <option key={value}>{value}</option>)}</select>
            </div>
            <div className="planning-review-stats"><strong>{visible.length} 条</strong><span>当前样本</span><strong>{rated.length ? `${positive} / ${rated.length}` : '暂无'}</strong><span>好评 / 有总体评分的样本</span></div>
            {visible.map(review => <article key={review.reviewId} className="planning-review">
                <div className="planning-review-meta"><strong>{review.teachers || '教师未提供'}</strong><span>{review.term || '学期未提供'}</span></div>
                <small>{review.courseCode ?? page.group.code} · 课评 #{review.reviewId}{review.timeCreated ? ` · ${review.timeCreated.slice(0, 10)}` : ''}</small>
                {review.rank && <p className="planning-rank">{review.rank}</p>}
                {review.title && <h3>{review.title}</h3>}<p className="planning-review-body">{review.content}</p>
                {review.truncated && <p className="planning-muted">此条正文已截断。</p>}
            </article>)}
            {!visible.length && <p className="planning-empty">当前已读取样本中没有符合条件的评价。</p>}
            {page.nextOffset !== null && <button type="button" className="secondary-button" disabled={busy} onClick={() => void read(page.group, page.nextOffset!)}>继续读取课评</button>}
            <p className="planning-review-notice">{page.notice}</p>
        </>}
    </section>
}
