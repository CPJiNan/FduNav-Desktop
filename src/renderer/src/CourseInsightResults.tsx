import {useEffect, useRef, useState} from 'react'
import {courseInsightDimensions, type CourseQuery, type CourseInsightReport} from '../../shared/course-search'
import {Icon} from './Icon'

export function CourseInsightResults({query, onSettings, onLlmSettings}: {query: CourseQuery; onSettings: () => void; onLlmSettings?: () => void}) {
    const api = window.courseSearch
    const [report, setReport] = useState<CourseInsightReport | null>(null)
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [attempt, setAttempt] = useState(0)
    const generation = useRef(0)
    const coverageDetails = useRef<HTMLDetailsElement>(null)
    useEffect(() => {
        const id = ++generation.current
        setBusy(true); setError(''); setReport(null)
        void api?.insights(query).then(result => {
            if (generation.current !== id) return
            if (result.ok) setReport(result.data)
            else setError(result.error)
        }).catch(() => {if (generation.current === id) setError('评价整理失败，请重试。')})
            .finally(() => {if (generation.current === id) setBusy(false)})
        return () => {generation.current++}
    }, [query.course, query.teacher, attempt])
    const sourceById = new Map(report?.sources.map(source => [source.id, source]))
    return <section className="course-insights" aria-label="智能评价整理" aria-busy={busy}>
        {busy && <div className="course-panel course-insights-loading" role="status"><Icon name="sparkles"/><div><strong>正在检索课程与教师，整理评价…</strong><p className="course-fine-print">包含姓名、缩写与上下文关联，自动过滤售卖内容。</p></div></div>}
        {error && <div className="course-error" role="alert"><p>{error}</p><div className="course-inline-actions"><button type="button" className="course-text-button" onClick={() => setAttempt(value => value + 1)}>重新整理</button><button type="button" className="course-text-button" onClick={onSettings}>旦挞设置</button>{onLlmSettings && <button type="button" className="course-text-button" onClick={onLlmSettings}>LLM 设置</button>}</div></div>}
        {report && !busy && <>
            <div className="course-insights-heading"><h2>{query.course}{query.teacher && ` · ${query.teacher}`}</h2><span className="course-fine-print">基于 {report.coverage.reviews} 条课评 · {report.coverage.floors} 条楼层</span></div>
            {report.warnings.length > 0 && <p className="course-insight-notice" role="status">本次整理范围有限，结论仅依据已读取材料。<a href="#course-insight-coverage" onClick={() => {if (coverageDetails.current) coverageDetails.current.open = true}}>查看范围</a></p>}
            {report.cards.length === 0 && <div className="course-panel course-empty">已读取的内容中暂无足够的评价依据，未生成评分或结论。</div>}
            <div className="course-insight-cards">{report.cards.map(card => <article className="course-panel course-insight-card" key={`${card.course}:${card.teacher}`}>
                <header className="course-section-heading"><div><h3>{card.teacher || '课程评价 · 教师未确认'}</h3><p className="course-fine-print">{card.course}</p></div>
                    {card.rating && <div className="course-insight-score"><strong>{card.rating.average.toFixed(1)}<small> / 5</small></strong><span>原课评均分 · {card.rating.count} 条</span></div>}
                </header>
                <dl className="course-insight-facts">{Object.entries(courseInsightDimensions).filter(([dimension]) => card.findings.some(item => item.dimension === dimension)).map(([dimension, label]) => {
                    const finding = card.findings.find(item => item.dimension === dimension)
                    const evidence = report.evidence.filter(item => finding?.evidenceIds.includes(item.id))
                    const samples = new Set(evidence.map(item => item.sourceId)).size
                    const hearsay = evidence.length > 0 && evidence.every(item => item.kind === 'hearsay')
                    return <div key={dimension}><dt>{label}</dt><dd><p>{finding!.text}</p><div className="course-insight-tags">{finding!.disputed && <span>反馈有分歧</span>}{samples === 1 && <span>单条材料</span>}{hearsay && <span>转述</span>}</div></dd></div>
                })}</dl>
                {card.findings.length < Object.keys(courseInsightDimensions).length && <p className="course-insight-missing">暂无依据：{Object.entries(courseInsightDimensions).filter(([dimension]) => !card.findings.some(item => item.dimension === dimension)).map(([, label]) => label).join('、')}</p>}
                {card.findings.length > 0 && <details className="course-insight-evidence"><summary>查看依据</summary>{report.evidence.filter(item => card.findings.some(finding => finding.evidenceIds.includes(item.id))).map(item => {
                    const source = sourceById.get(item.sourceId)
                    return <blockquote key={item.id}><p>{item.quote}</p><footer>{source?.title ?? item.sourceId}{source?.term && ` · ${source.term}`}{item.kind === 'hearsay' && ' · 转述'}</footer></blockquote>
                })}</details>}
            </article>)}</div>
            <details ref={coverageDetails} id="course-insight-coverage" className="course-insight-coverage"><summary>读取范围与限制</summary><p>读取 {report.coverage.threads} 个帖子，其中 {report.coverage.completeThreads} 个已读至返回末尾；{report.coverage.analyzedSources} 条正文已交由模型提取。{report.coverage.unprocessedSources > 0 && `另有 ${report.coverage.unprocessedSources} 条正文未分析。`}</p>{report.warnings.map(warning => <p key={warning}>{warning}</p>)}<p>匿名经历仅供选课参考；未确认覆盖平台全部历史内容。</p></details>
        </>}
    </section>
}
