import {useState} from 'react'
import {Icon} from './Icon'
import type {CourseQuery} from '../../shared/course-search'
export type {CourseQuery} from '../../shared/course-search'
import {CourseReviewResults} from './CourseReviewResults'
import {CoursePostResults} from './CoursePostResults'
import {CourseInsightResults} from './CourseInsightResults'
import './styles/course-search.css'

export function CourseSearchPage({onResearchSettings, onLlmSettings}: {onResearchSettings: () => void; onLlmSettings?: () => void}) {
    const [course, setCourse] = useState('')
    const [teacher, setTeacher] = useState('')
    const [query, setQuery] = useState<(CourseQuery & {id: number}) | null>(null)
    const [rawOpen, setRawOpen] = useState(false)
    const api = window.courseSearch
    return <section className="course-search-page" aria-label="课程评价">
        <header className="course-search-header"><h1>课程评价</h1>
            <button type="button" className="icon-button" aria-label="旦挞设置" title="旦挞设置" onClick={onResearchSettings}><Icon name="settings"/></button></header>
        <form className="course-search-form course-panel" onSubmit={event => {
            event.preventDefault()
            if (!api || !course.trim()) return
            setRawOpen(false)
            setQuery({course: course.trim(), teacher: teacher.trim(), id: (query?.id ?? 0) + 1})
        }}>
            <label>课程<input aria-label="课程名称或代码" autoComplete="off" value={course} onChange={event => setCourse(event.target.value)} maxLength={200} required placeholder="名称或代码"/></label>
            <label>教师<span className="course-muted">（选填）</span><input aria-label="授课教师（选填）" autoComplete="off" value={teacher} onChange={event => setTeacher(event.target.value)} maxLength={100} placeholder="姓名"/></label>
            <button type="submit" className="primary-button" disabled={!api || !course.trim()}><Icon name="sparkles"/>整理评价</button>
        </form>
        {!api && <p className="course-error" role="alert">课程查询服务不可用，请重启应用后重试。</p>}
        {query && <div key={query.id}>
            <CourseInsightResults query={query} onSettings={onResearchSettings} onLlmSettings={onLlmSettings}/>
            <details className="course-originals" onToggle={event => setRawOpen(event.currentTarget.open)}>
                <summary>浏览原始课评与帖子</summary>
                {rawOpen && <RawCourseResults query={query} onSettings={onResearchSettings}/>}
            </details>
        </div>}
    </section>
}

function RawCourseResults({query, onSettings}: {query: CourseQuery; onSettings: () => void}) {
    const [source, setSource] = useState('posts')
    // Keep manual source browsing available without launching another model search on mount.
    return <div>
        <div className="course-results-toolbar">
                <div className="course-source-tabs" role="group" aria-label="内容来源">{[{id: 'posts', label: '相关讨论'}, {id: 'reviews', label: '课评'}].map(item => <button type="button" key={item.id} aria-pressed={source === item.id} onClick={() => setSource(item.id)}>{item.label}</button>)}</div></div>
            <div className="course-results-grid single-source">
                <div hidden={source === 'posts'}><CourseReviewResults query={query} onSettings={onSettings}/></div>
                <div hidden={source === 'reviews'}><CoursePostResults query={query} intelligent={false} onSettings={onSettings}/></div>
            </div>
    </div>
}

export function SourceError({message, retry, onSettings}: {message: string; retry: () => void; onSettings: () => void}) {
    return <div className="course-error" role="alert"><p>{message}</p><div className="course-inline-actions"><button type="button" className="course-text-button" onClick={retry}>重试</button><button type="button" className="course-text-button" onClick={onSettings}>旦挞设置</button></div></div>
}

export function HighlightedText({text, words}: {text: string; words: string[]}) {
    const escaped = [...new Set(words.map(word => word.trim()).filter(Boolean))].sort((a, b) => b.length - a.length)
        .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    if (!escaped.length) return <>{text}</>
    const pattern = new RegExp(`(${escaped.join('|')})`, 'gi')
    return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}
