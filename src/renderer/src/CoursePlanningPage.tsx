import {useEffect, useRef, useState} from 'react'
import {type PlanningState, type PlanCourse, prioritizeCourses, selectionCredits, isRequiredCourse, studyStatusLabels} from '../../shared/course-planning'
import type {Result} from '../../shared/accounts'
import {Icon} from './Icon'
import {ConfirmDialog} from './ConfirmDialog'
import {CourseReviewsPanel} from './CourseReviewsPanel'
import './styles/calendar.css'
import './styles/course-planning.css'

const filters = [
    {id: 'unfinished', label: '待安排'}, {id: 'required', label: '未完成必修'},
    {id: 'selected', label: '我的备选'}, {id: 'all', label: '全部课程'},
] as const

export function CoursePlanningPage({onResearchSettings}: {onResearchSettings: () => void}) {
    const api = window.coursePlanning
    const [state, setState] = useState<PlanningState>({plan: null, selectedCodes: [], targetCredits: 20})
    const [loading, setLoading] = useState(true)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [message, setMessage] = useState('')
    const [query, setQuery] = useState('')
    const [module, setModule] = useState('')
    const [filter, setFilter] = useState<string>('unfinished')
    const [course, setCourse] = useState<PlanCourse | null>(null)
    const [importing, setImporting] = useState(false)
    const [paste, setPaste] = useState('')
    const [importError, setImportError] = useState('')
    const [target, setTarget] = useState('20')
    const active = useRef(false)
    const pending = useRef(false)

    useEffect(() => {
        let cancelled = false
        active.current = true
        if (!api) {setError('选课规划服务不可用。'); setLoading(false); return}
        void api.get().then(result => {
            if (cancelled) return
            if (result.ok) {setState(result.data); setTarget(String(result.data.targetCredits))}
            else setError(result.error)
        }).catch(() => {if (!cancelled) setError('无法读取选课规划，请重新打开页面。')})
            .finally(() => {if (!cancelled) setLoading(false)})
        return () => {cancelled = true; active.current = false}
    }, [api])

    async function mutate(work: () => Promise<Result<PlanningState>>, success: string, importAction = false) {
        if (pending.current) return
        pending.current = true; setBusy(true); setError(''); setMessage(''); setImportError('')
        try {
            const result = await work()
            if (!active.current) return
            if (result.ok) {
                setState(result.data); setTarget(String(result.data.targetCredits)); setMessage(success)
                if (importAction) {setImporting(false); setPaste('')}
                if (course) setCourse(result.data.plan?.courses.find(item => item.code === course.code) ?? null)
            } else if (importAction) setImportError(result.error)
            else setError(result.error)
        } catch {
            if (active.current) {
                if (importAction) setImportError('导入失败，请重试。')
                else setError('操作失败，请重试。')
            }
        } finally {
            pending.current = false
            if (active.current) setBusy(false)
        }
    }
    async function openSource() {
        if (!api) return
        try {const result = await api.openSource(); if (active.current && !result.ok) setError(result.error)}
        catch {if (active.current) setError('无法打开教务系统，请重试。')}
    }
    function toggle(item: PlanCourse) {
        if (!api) return
        const selectedCodes = state.selectedCodes.includes(item.code)
            ? state.selectedCodes.filter(code => code !== item.code) : [...state.selectedCodes, item.code]
        void mutate(() => api.saveSelection({selectedCodes, targetCredits: state.targetCredits}), '备选清单已保存。')
    }
    const plan = state.plan
    const courses = plan?.courses ?? []
    const modules = [...new Set(courses.map(item => item.module).filter(Boolean))]
    const selected = new Set(state.selectedCodes)
    const credits = selectionCredits(courses, state.selectedCodes)
    const remainingRequired = courses.filter(item => item.status === 'not-taken' && isRequiredCourse(item)).length
    const visible = prioritizeCourses(courses).filter(item => {
        if (module && item.module !== module) return false
        if (query && !`${item.code} ${item.name} ${item.teachers}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) return false
        if (filter === 'selected') return selected.has(item.code)
        if (filter === 'required') return item.status === 'not-taken' && isRequiredCourse(item)
        if (filter === 'unfinished') return item.status === 'not-taken' || item.status === 'unknown'
        return true
    })

    return <section className="planning-page" aria-label="选课规划">
        <header className="planning-toolbar"><div><span className="planning-eyebrow">学习安排</span><h1>选课规划</h1><p>对照培养方案，结合课程评价，整理自己的备选清单。</p></div>
            <div className="planning-actions">
                <button type="button" className="secondary-button" disabled={!api} onClick={() => void openSource()}><Icon name="external"/>教务系统</button>
                <button type="button" className="secondary-button" disabled={!api || busy || loading} onClick={() => {setImportError(''); setImporting(true)}}>粘贴导入</button>
                <button type="button" className="primary-button" disabled={!api || busy || loading} onClick={() => api && void mutate(() => api.sync(), '培养方案已同步。')}><Icon name="refresh"/>{busy ? '处理中…' : '同步培养方案'}</button>
            </div>
        </header>
        {error && <p className="planning-error" role="alert">{error}</p>}
        {message && <p className="planning-message" role="status">{message}</p>}
        {loading && <p className="planning-empty" role="status">正在读取培养方案…</p>}
        {!loading && !plan && <div className="planning-panel planning-welcome"><Icon name="book"/><h2>从你的培养方案开始</h2><p>同步个人培养方案，查看修读状态和模块要求，再为备选课程查阅旦挞评价。</p><p className="planning-muted">本科生可尝试教务同步；也可以从学校页面复制包含表头的课程表，选择“粘贴导入”。</p></div>}
        {plan && <>
            <div className="planning-summary" aria-label="培养方案概览">
                <div className="planning-panel"><span>方案内课程</span><strong>{courses.length}<small> 门</small></strong></div>
                <div className="planning-panel"><span>明确未完成的必修</span><strong>{remainingRequired}<small> 门</small></strong></div>
                <div className="planning-panel"><span>我的备选</span><strong>{selected.size}<small> 门 · {credits.known} 学分{credits.unknown > 0 && ` + ${credits.unknown} 门学分待核实`}</small></strong></div>
            </div>
            <div className="planning-layout">
                <div className="planning-main">
                    <section className="planning-panel"><div className="planning-section-heading"><h2>培养方案</h2><span className="planning-muted">{plan.source === 'synced' ? '教务同步' : '手动粘贴'} · {new Date(plan.updatedAt).toLocaleString('zh-CN')}</span></div>
                        {plan.requirements.length > 0 && <div className="planning-requirements">{plan.requirements.map((requirement, index) => {
                            const remaining = requirement.completed === null ? null : Math.max(0, Math.round((requirement.required - requirement.completed) * 100) / 100)
                            return <div className="planning-requirement" key={`${requirement.name}-${index}`}><strong>{requirement.name}</strong>
                                <span>要求 {requirement.required} · 已完成 {requirement.completed ?? '未知'} 学分</span>
                                {remaining !== null && <><progress aria-label={`${requirement.name}学分完成情况`} max={requirement.required || 1} value={Math.min(requirement.completed!, requirement.required)}/><span>{remaining ? `还需 ${remaining} 学分` : '已达到所列要求'}</span></>}
                            </div>
                        })}</div>}
                        <details className="planning-data-note"><summary>数据范围与待核实事项</summary>{plan.warnings.map(warning => <p key={warning}>{warning}</p>)}</details>
                    </section>
                    <section className="planning-panel"><div className="planning-list-toolbar"><div className="planning-tabs" role="group" aria-label="筛选课程">{filters.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} className={filter === item.id ? 'is-active' : ''} onClick={() => setFilter(item.id)}>{item.label}</button>)}</div>
                        <div className="planning-filters"><input aria-label="搜索方案课程" placeholder="搜索课程、代码或教师" value={query} onChange={event => setQuery(event.target.value)}/><select aria-label="课程模块" value={module} onChange={event => setModule(event.target.value)}><option value="">全部模块</option>{modules.map(value => <option key={value}>{value}</option>)}</select></div>
                    </div>
                        <div className="planning-list-caption"><span>{visible.length} 门课程</span><span>优先显示明确未完成的必修课程</span></div>
                        <div className="planning-course-list">{visible.map(item => <article className={`planning-course ${course?.code === item.code ? 'is-active' : ''}`} key={item.code}>
                            <div className="planning-course-heading"><div><button type="button" className="planning-course-name" onClick={() => setCourse(item)}>{item.name}</button><p className="planning-muted">{item.code} · {item.credits ?? '待核实'} 学分</p></div><span className={`planning-status is-${item.status}`}>{studyStatusLabels[item.status]}</span></div>
                            <p className="planning-course-meta">{[item.module, item.nature, item.suggestedTerm && `建议学期：${item.suggestedTerm}`, item.teachers].filter(Boolean).join(' · ') || '模块与建议学期待核实'}</p>
                            <div className="planning-course-actions"><button type="button" className="planning-text-button" onClick={() => setCourse(item)}><Icon name="cup"/>查看课评</button><button type="button" className={`secondary-button ${selected.has(item.code) ? 'is-selected' : ''}`} disabled={busy || item.status === 'passed' || item.status === 'in-progress'} aria-pressed={selected.has(item.code)} onClick={() => toggle(item)}>{selected.has(item.code) ? '移出备选' : '加入备选'}</button></div>
                        </article>)}</div>
                        {!visible.length && <p className="planning-empty">没有符合条件的课程。可切换“全部课程”或调整筛选。</p>}
                    </section>
                </div>
                <aside className="planning-aside">
                    <section className="planning-panel planning-selection"><div className="planning-section-heading"><h2>我的备选</h2><Icon name="todo"/></div>
                        <p className="planning-muted">备选清单保存在本机，不会提交选课。</p>
                        <form className="planning-target" onSubmit={event => {
                            event.preventDefault()
                            const targetCredits = Number(target)
                            if (!api) return
                            if (!Number.isFinite(targetCredits) || targetCredits < 1 || targetCredits > 60) {setError('目标学分须为 1–60。'); return}
                            void mutate(() => api.saveSelection({selectedCodes: state.selectedCodes, targetCredits}), '目标学分已保存。')
                        }}><label>本次目标学分<input type="number" min="1" max="60" step="0.5" value={target} onChange={event => setTarget(event.target.value)} required disabled={busy}/></label><button type="submit" className="secondary-button" disabled={busy || Number(target) === state.targetCredits}>保存</button></form>
                        <p className={`planning-credit-count ${credits.known > state.targetCredits ? 'is-over' : ''}`}><strong>{credits.known}</strong> / {state.targetCredits} 学分</p>
                        <progress aria-label="备选课程已知学分与目标" max={state.targetCredits} value={Math.min(credits.known, state.targetCredits)}/>
                        {credits.unknown > 0 && <p className="planning-muted">另有 {credits.unknown} 门学分未知，未计入进度。</p>}
                        {credits.known > state.targetCredits && <p className="planning-warning">已知学分已超出本次目标。</p>}
                        <div className="planning-selected-list">{courses.filter(item => selected.has(item.code)).map(item => <div key={item.code}><button className="planning-text-button" type="button" onClick={() => setCourse(item)}>{item.name}</button><button className="icon-button" type="button" aria-label={`移除${item.name}`} disabled={busy} onClick={() => toggle(item)}><Icon name="close"/></button></div>)}</div>
                        {!selected.size && <p className="planning-muted">从左侧加入课程，比较学分和课评。</p>}
                    </section>
                    {course ? <CourseReviewsPanel key={course.code} course={course} onSettings={onResearchSettings}/> : <section className="planning-panel planning-review-placeholder"><Icon name="cup"/><h2>选课前，看看同学怎么说</h2><p>点击课程名称或“查看课评”，按课程组、教师和学期阅读旦挞评价。</p></section>}
                </aside>
            </div>
        </>}
        {importing && <ConfirmDialog title="粘贴培养方案" message="从教务系统复制包含表头的课程表。需包含课程代码与课程名称，可一并复制学分、课程模块、课程性质、修读状态和建议学期。导入将替换当前方案，并保留仍适用的备选课程。" confirmLabel="导入方案" busy={busy} onCancel={() => {if (!busy) setImporting(false)}} onConfirm={() => api && void mutate(() => api.importText(paste), '培养方案已导入。', true)} details={<><textarea className="planning-paste" aria-label="培养方案课程表" rows={12} maxLength={1_000_000} value={paste} disabled={busy} placeholder={'课程代码\t课程名称\t学分\t课程性质\t修读状态\nCOMP110001\t示例课程\t3\t必修\t未修'} onChange={event => setPaste(event.target.value)}/>{importError && <p className="planning-error" role="alert">{importError}</p>}</>}/>} 
    </section>
}
