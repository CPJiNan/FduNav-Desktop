import {useEffect, useMemo, useRef, useState} from 'react'
import {addToPlan, conflicts, fromTimetable, weekText, type CourseBatch, type Lesson} from '../../shared/course-planner'
import {Icon} from './Icon'
import './styles/course-planner.css'

const days = ['一','二','三','四','五','六','日']
const periods = Array.from({length:15}, (_,index) => index+1)
const when = (day:number, start:number, end:number) => '周'+days[day-1]+' '+start+(end===start?'':'–'+end)+'节'

export function CoursePlannerPage({username}: {username:string}) {
    const key = 'fdunav:course-planner:v1:'+username
    const [batch,setBatch] = useState<CourseBatch | null>(() => {
        try {return JSON.parse(localStorage.getItem(key) ?? 'null')} catch {return null}
    })
    const [plan,setPlan] = useState<Lesson[]>(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(key+':draft') ?? 'null')
            if (batch && saved?.id===batch.id && Array.isArray(saved.lessons)) return saved.lessons
        } catch { /* Use the official selection. */ }
        return batch?.selected ?? []
    })
    const [undo,setUndo] = useState<Lesson[][]>([])
    const [query,setQuery] = useState(''), [target,setTarget] = useState<Lesson | null>(null)
    const [limit,setLimit] = useState(40), [week,setWeek] = useState(0)
    const [busy,setBusy] = useState(false), [error,setError] = useState('')
    const search = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (batch) return
        let active = true
        void window.timetable?.cached().then(result => {
            if (!active || !result.ok || !result.data) return
            const table = result.data, selected = fromTimetable(table)
            setBatch({id:'cached:'+table.semesterId,label:table.semesters.find(s=>s.id===table.semesterId)?.name ?? '已缓存课表',selected,lessons:[]})
            setPlan(selected)
        }).catch(()=>{})
        return () => {active=false}
    },[batch])
    function save(next: Lesson[], id=batch?.id) {
        setPlan(next)
        if (id) try {localStorage.setItem(key+':draft',JSON.stringify({id,lessons:next}))}
        catch {setError('本机存储空间不足，本次方案仅在当前页面有效。')}
    }
    function change(next:Lesson[]) {
        setUndo(u=>[...u,plan]); save(next)
    }
    async function sync() {
        setBusy(true);setError('')
        try {
            if (!window.timetable?.courseBatch) throw Error('请重启桌面应用以加载选课接口。')
            const result = await window.timetable.courseBatch()
            if (!result.ok) throw Error(result.error)
            const next=result.data
            let draft=next.selected
            if (batch?.id===next.id) {
                const removed=new Set(batch.selected.filter(l=>!plan.some(p=>p.id===l.id)).map(l=>l.id))
                draft=draft.filter(l=>!removed.has(l.id))
                for (const added of plan.filter(l=>!batch.selected.some(b=>b.id===l.id))) {
                    const current=next.lessons.find(l=>l.id===added.id)
                    if (current) draft=addToPlan(draft,current)
                }
            }
            setBatch(next);setUndo([]);setTarget(null);setQuery('');setWeek(0);setLimit(40)
            try {localStorage.setItem(key,JSON.stringify(next))}
            catch {setError('教学班已加载，但本机空间不足以缓存本批次。')}
            save(draft,next.id)
        } catch (e) {setError(e instanceof Error?e.message:'同步学校选课失败。')}
        finally {setBusy(false)}
    }
    const results=useMemo(()=>{
        const word=query.trim().toLowerCase()
        return (batch?.lessons ?? []).filter(l=>(!target || l.course===target.course) &&
            [l.name,l.code,l.teacher].some(v=>v.toLowerCase().includes(word)))
    },[batch,query,target])
    const overlaps=useMemo(()=>plan.flatMap((a,i)=>plan.slice(i+1).flatMap(b=>conflicts(a,b).map(hit=>({...hit,a,b})))),[plan])
    const weeks=useMemo(()=>[...new Set(plan.flatMap(l=>l.meetings.flatMap(m=>m.weeks)))].sort((a,b)=>a-b),[plan])
    const visibleWeek=weeks.includes(week)?week:0
    function alternatives(lesson: Lesson) {
        setTarget(lesson);setQuery('');setLimit(40);search.current?.focus()
    }
    return <section className="course-planner" aria-label="选课助手">
        <header><div><h1>选课助手</h1><small>{batch?.label ?? '尚未同步选课批次'}</small></div>
            <button className="primary-button" disabled={busy} onClick={sync}><Icon name="refresh"/>{busy?'等待学校选课系统…':'同步学校选课'}</button></header>
        {error && <p role="alert">{error}</p>}
        <div className="planner-layout">
            <section className="planner-catalog"><h2>教学班 <small>{results.length}</small></h2>
                <label className="planner-search"><Icon name="search"/><input ref={search} aria-label="搜索教学班" placeholder="课名、课号或教师" value={query}
                    onChange={e=>{setQuery(e.target.value);setLimit(40)}}/></label>
                {target && <button className="secondary-button" onClick={()=>setTarget(null)} title="取消同课程筛选">{target.name} · 换班 <Icon name="close"/></button>}
                <div className="planner-results">{results.slice(0,limit).map(l=>{
                    const selected=plan.some(p=>p.id===l.id)
                    const blocked=plan.filter(p=>p.course!==l.course && conflicts(l,p).length)
                    return <article key={l.id}><strong>{l.name}</strong><small>{[l.code,l.teacher].filter(Boolean).join(' · ')}</small>
                        {l.meetings.map((m,i)=><small key={i}>{when(m.day,m.start,m.end)} · {weekText(m.weeks)} {m.room}</small>)}
                        {l.incomplete && <small>上课时间待核对</small>}
                        {blocked.length>0 && <small className="planner-warn">与{blocked.map(p=>p.name).join('、')}冲突或周次待核对</small>}
                        <button className="secondary-button" disabled={selected || busy} onClick={()=>change(addToPlan(plan,l))}>
                            {selected?'已在方案':plan.some(p=>p.course===l.course)?'换到此班':'加入方案'}</button>
                    </article>
                })}{results.length>limit && <button className="secondary-button" onClick={()=>setLimit(limit+40)}>显示更多教学班</button>}
                {!results.length && <p>{batch?.lessons.length?'没有匹配的教学班。':'同步后显示学校当前批次的教学班。'}</p>}</div>
            </section>
            <section className="planner-schedule"><div className="planner-toolbar"><h2>方案课表</h2>
                <select aria-label="课表教学周" value={visibleWeek} onChange={e=>setWeek(Number(e.target.value))}><option value={0}>全部周次</option>{weeks.map(w=><option key={w} value={w}>第 {w} 周</option>)}</select>
                <button disabled={!undo.length || busy} className="secondary-button" onClick={()=>{save(undo[undo.length-1]);setUndo(undo.slice(0,-1))}}>撤销</button></div>
                {overlaps.map(({a,b,day,start,end,weeks:ws,uncertain},i)=><div className="planner-conflict" key={i}>
                    <strong>{uncertain?'可能冲突':'时间冲突'}</strong> {when(day,start,end)} · {weekText(ws)}
                    <div>{[a,b].map(l=><button key={l.id} onClick={()=>alternatives(l)}>{l.name} · 换班</button>)}</div>
                </div>)}
                <div className="planner-grid-wrap"><table aria-label="每周方案课表"><thead><tr><th>节</th>{days.map(d=><th key={d}>周{d}</th>)}</tr></thead>
                    <tbody>{periods.map(unit=><tr key={unit}><th>{unit}</th>{days.map((d,i)=>{
                        const active=plan.filter(l=>l.meetings.some(m=>m.day===i+1&&unit>=m.start&&unit<=m.end&&(!visibleWeek||!m.weeks.length||m.weeks.includes(visibleWeek))))
                        const clash=overlaps.some(h=>h.day===i+1&&unit>=h.start&&unit<=h.end&&(!visibleWeek||h.uncertain||h.weeks.includes(visibleWeek)))
                        return <td key={d} className={clash?'has-conflict':''}>{active.map(l=><button key={l.id} title={l.name+' · '+l.teacher} onClick={()=>alternatives(l)}>{l.name}</button>)}</td>
                    })}</tr>)}</tbody></table></div>
                <h2>方案课程 <small>{plan.length}</small></h2>
                {plan.map(l=><div className="planner-plan-row" key={l.id}><span>{l.name} <small>{l.code} {l.teacher} {l.incomplete?'时间待核对':''}</small></span>
                    <button onClick={()=>alternatives(l)}>换班</button><button disabled={busy} onClick={()=>change(plan.filter(p=>p.id!==l.id))}>移除</button></div>)}
            </section>
        </div>
    </section>
}
