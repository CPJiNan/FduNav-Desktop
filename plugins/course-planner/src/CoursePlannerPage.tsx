import {storage as localStorage} from '../../shared/storage'
import {useEffect, useMemo, useRef, useState, type PointerEvent} from 'react'
import {addToPlan, conflicts, fromTimetable, weekText, normalizeLessons, type CourseBatch, type Lesson} from '../../../src/shared/course-planner'
import {Icon} from '../../../src/renderer/src/Icon'
import {ScheduleBoard, rowHeight, courseTone, meetingTime} from './ScheduleBoard'
import type {ArrangeResult} from './auto-arrange'
import type {Meeting} from '../../../src/shared/course-planner'
import './styles/course-planner.css'

const days = ['一','二','三','四','五','六','日']
const when = (day:number, start:number, end:number) => '周'+days[day-1]+' '+start+(end===start?'':'–'+end)+'节'
function enrollment(lesson: Lesson) {
    if (lesson.enrolled === undefined && lesson.capacity === undefined) return null
    const current = lesson.enrolled
    const probability = lesson.capacity === undefined || current === undefined ? null : current <= 0 ? 1 : Math.min(1, lesson.capacity / current)
    return {current, probability}
}

export function CoursePlannerPage({username}: {username:string}) {
    const key = 'fdunav:course-planner:v1:'+username
    const [batch,setBatch] = useState<CourseBatch | null>(() => {
        try {
            const saved=JSON.parse(localStorage.getItem(key) ?? 'null')
            return saved ? {...saved,lessons:normalizeLessons(saved.lessons),selected:normalizeLessons(saved.selected)} : null
        } catch {return null}
    })
    const [plan,setPlan] = useState<Lesson[]>(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(key+':draft') ?? 'null')
            if (batch && saved?.id===batch.id && Array.isArray(saved.lessons)) return normalizeLessons(saved.lessons)
        } catch { /* Use the official selection. */ }
        return batch?.selected ?? []
    })
    const [undo,setUndo] = useState<Lesson[][]>([])
    const [query,setQuery] = useState(''), [target,setTarget] = useState<Lesson | null>(null)
    const [limit,setLimit] = useState(40), [week,setWeek] = useState(0)
    const [busy,setBusy] = useState(false), [error,setError] = useState('')
    const [ui,setUi] = useState<{auto:boolean;pinned:string[]}>(()=>{
        try {
            const saved=JSON.parse(localStorage.getItem(key+':ui') ?? 'null')
            if (saved && typeof saved.auto==='boolean' && Array.isArray(saved.pinned) && saved.pinned.every((v:unknown)=>typeof v==='string')) return saved
        } catch { /* Use the default drag settings. */ }
        return {auto:true,pinned:[]}
    })
    const [solving,setSolving] = useState(false)
    const [message,setMessage] = useState('')
    const [failedChoice,setFailedChoice] = useState<Lesson | null>(null)
    const [lastChange,setLastChange] = useState<{before:Lesson[];after:Lesson[]} | null>(null)
    const [listMode,setListMode] = useState<'catalog'|'plan'>('catalog')
    const [drag,setDrag] = useState<{lesson:Lesson;fromBoard:boolean} | null>(null)
    const [hover,setHover] = useState<Lesson | null>(null)
    const [teacherChoices,setTeacherChoices] = useState<{options:Lesson[]}|null>(null)
    const worker=useRef<Worker | null>(null), request=useRef(0), operation=useRef(false)
    const root=useRef<HTMLElement>(null), grid=useRef<HTMLDivElement>(null)
    const suppressClick=useRef(false)
    const scrollFrame=useRef<number | null>(null)
    const gesture=useRef<{lesson:Lesson;fromBoard:boolean;element:HTMLElement;pointer:number;x:number;y:number;offset:number;moved:boolean;hover:Lesson|null;matches:Lesson[]} | null>(null)
    useEffect(()=>()=>{request.current++;worker.current?.terminate();if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current)},[])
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
        setLastChange({before:plan,after:next})
        setUndo(u=>[...u,plan]); save(next)
    }
    function settings(next: typeof ui) {
        setUi(next);localStorage.setItem(key+':ui',JSON.stringify(next))
    }
    function pin(lesson:Lesson) {
        settings({...ui,pinned:ui.pinned.includes(lesson.course)?ui.pinned.filter(c=>c!==lesson.course):[...ui.pinned,lesson.course]})
    }
    function commit(next:Lesson[]) {
        change(next);setMessage('');setFailedChoice(null)
    }
    function apply(candidate:Lesson | null) {
        if (busy || operation.current) return
        if (candidate && ui.pinned.includes(candidate.course) && plan.some(l=>l.course===candidate.course&&l.id!==candidate.id)) {
            setMessage('这门课已固定，请先取消固定再换班。');return
        }
        if (candidate && plan.some(l=>l.id===candidate.id)) return
        const next=candidate?addToPlan(plan,candidate):plan
        const hasConflicts=next.some((a,i)=>next.slice(i+1).some(b=>conflicts(a,b).length))
        if (candidate && (!ui.auto || !hasConflicts)) {commit(next);return}
        setSolving(true);operation.current=true;setMessage('');setFailedChoice(null)
        const instance=worker.current ?? new Worker(new URL('./arrange.worker.ts',import.meta.url),{type:'module'})
        worker.current=instance
        const id=++request.current
        instance.onmessage=(event:MessageEvent<{id:number;result?:ArrangeResult;error?:string}>)=>{
            if (event.data.id!==request.current) return
            operation.current=false;setSolving(false)
            const result=event.data.result
            if (result?.status==='solved') commit(result.plan)
            else {
                setMessage(event.data.error ?? (result?.status==='limited'?'本次搜索未找到完整方案，可以固定部分课程后缩小范围重试。':'当前可用教学班无法消除全部冲突，可以取消部分固定或手动换班。'))
                setFailedChoice(candidate)
            }
        }
        instance.onerror=()=>{
            operation.current=false;setSolving(false);setMessage('自动调课失败，请重试。')
            instance.terminate();worker.current=null
        }
        instance.postMessage({id,input:{plan,catalog:batch?.lessons ?? [],candidate,pinned:ui.pinned}})
    }
    async function sync() {
        setBusy(true);setError('')
        try {
            if (!window.timetable?.courseBatch) throw Error('请重启桌面应用以加载选课接口。')
            const result = await window.timetable.courseBatch()
            if (!result.ok) throw Error(result.error)
            const next={...result.data,lessons:normalizeLessons(result.data.lessons),selected:normalizeLessons(result.data.selected)}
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
            setLastChange(null);setMessage('');setFailedChoice(null);setTeacherChoices(null)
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
        setTarget(lesson);setQuery('');setLimit(40);setListMode('catalog')
    }
    const disabled=busy||solving
    const choices=useMemo(()=>{
        if (!drag) return []
        const options=drag.fromBoard?(batch?.lessons ?? []).filter(l=>l.course===drag.lesson.course):[drag.lesson]
        return options.filter(l=>!l.incomplete && l.meetings.length && (!visibleWeek || l.meetings.some(m=>!m.weeks.length||m.weeks.includes(visibleWeek))))
    },[drag,batch,visibleWeek])
    function startDrag(event:PointerEvent<HTMLElement>,lesson:Lesson,meeting?:Meeting) {
        if (disabled || event.button!==0 || (!meeting && (event.target as HTMLElement).closest('button'))) return
        const element=event.currentTarget
        gesture.current={lesson,fromBoard:!!meeting,element,pointer:event.pointerId,x:event.clientX,y:event.clientY,
            offset:meeting?Math.floor((event.clientY-element.getBoundingClientRect().top)/rowHeight):0,moved:false,hover:null,matches:[]}
        element.setPointerCapture(event.pointerId)
    }
    function moveDrag(event:PointerEvent<HTMLElement>) {
        const g=gesture.current
        if (!g || g.pointer!==event.pointerId) return
        if (!g.moved && Math.hypot(event.clientX-g.x,event.clientY-g.y)<6) return
        if (!g.moved) {g.moved=true;setDrag({lesson:g.lesson,fromBoard:g.fromBoard})}
        event.preventDefault()
        root.current?.style.setProperty('--drag-x',event.clientX+14+'px')
        root.current?.style.setProperty('--drag-y',event.clientY+14+'px')
        if (scrollFrame.current!==null) cancelAnimationFrame(scrollFrame.current)
        trackDrag(event.clientX,event.clientY)
    }
    function trackDrag(clientX:number,clientY:number) {
        scrollFrame.current=null
        const g=gesture.current
        if (!g?.moved) return
        const board=grid.current
        let match:Lesson | null=null
        if (board && document.elementFromPoint(clientX,clientY)?.closest('.planner-week-grid')===board) {
            const scroll=board.closest('.planner-grid-wrap')
            const viewport=scroll?.getBoundingClientRect()
            if (viewport && scroll) {
                const previous=scroll.scrollTop
                if (clientY>viewport.bottom-30) scroll.scrollTop+=10
                if (clientY<viewport.top+50) scroll.scrollTop-=10
                if (scroll.scrollTop!==previous) scrollFrame.current=requestAnimationFrame(()=>trackDrag(clientX,clientY))
            }
            const bounds=board.getBoundingClientRect()
            const day=Math.floor((clientX-bounds.left-42)/((bounds.width-42)/7))+1
            const unit=Math.floor((clientY-bounds.top)/rowHeight)+1
            const start=unit-g.offset
            const options=g.fromBoard?(batch?.lessons ?? []).filter(l=>l.course===g.lesson.course):[g.lesson]
            const candidates=options.filter(l=>!l.incomplete&&l.meetings.some(m=>m.day===day&&unit>=m.start&&unit<=m.end&&(!visibleWeek||!m.weeks.length||m.weeks.includes(visibleWeek))))
            const distance=(l:Lesson)=>Math.min(...l.meetings.filter(m=>m.day===day&&unit>=m.start&&unit<=m.end).map(m=>Math.abs(m.start-start)))
            const blockers=(l:Lesson)=>plan.filter(p=>p.course!==l.course&&conflicts(l,p).length).length
            candidates.sort((a,b)=>distance(a)-distance(b)||blockers(a)-blockers(b)||Number(b.teacher===g.lesson.teacher)-Number(a.teacher===g.lesson.teacher)||a.code.localeCompare(b.code))
            g.matches=candidates
            match=candidates[0] ?? null
        }
        if (!match) g.matches=[]
        if (g.hover?.id!==match?.id) {g.hover=match;setHover(match)}
    }
    function endDrag(cancelled=false) {
        const g=gesture.current
        if (scrollFrame.current!==null) cancelAnimationFrame(scrollFrame.current)
        scrollFrame.current=null
        gesture.current=null;setDrag(null);setHover(null)
        if (!g) return
        if (g.element.hasPointerCapture(g.pointer)) g.element.releasePointerCapture(g.pointer)
        if (g.moved) {
            suppressClick.current=true
            setTimeout(()=>{suppressClick.current=false},0)
            if (!cancelled && g.hover) {
                const options=[...new Map(g.matches.map(option=>[option.id,option])).values()]
                if (options.length>1) setTeacherChoices({options})
                else apply(g.hover)
            }
        }
    }
    const changes=lastChange?.after.filter(l=>lastChange.before.find(b=>b.course===l.course)?.id!==l.id) ?? []
    return <section ref={root} className={'course-planner'+(drag?' is-dragging':'')} aria-label="选课助手"
        onPointerMove={moveDrag} onPointerUp={()=>endDrag()} onPointerCancel={()=>endDrag(true)}
        onLostPointerCapture={()=>{if(gesture.current)endDrag(true)}}
        onKeyDown={event=>{
            if (event.key!=='Escape') return
            if (teacherChoices) {event.preventDefault();setTeacherChoices(null);return}
            if (gesture.current) {event.preventDefault();endDrag(true)}
        }}
        onClickCapture={event=>{if(suppressClick.current){event.preventDefault();event.stopPropagation();suppressClick.current=false}}}>
        <header className="planner-header">
            <div><h1>选课助手</h1><small>{batch?.label ?? '同步学校选课，开始安排课表'}</small></div>
            <div className="planner-header-actions">
                <label className="planner-auto"><input type="checkbox" checked={ui.auto} disabled={disabled}
                    onChange={event=>settings({...ui,auto:event.target.checked})}/>自动联动</label>
                <button className="secondary-button" disabled={disabled} onClick={sync}><Icon name="refresh"/>{busy?'等待学校选课…':'同步学校选课'}</button>
            </div>
        </header>
        {error && <p className="planner-error" role="alert">{error}</p>}
        <div className="planner-layout">
            <section className="planner-catalog">
                <div className="planner-list-tabs" role="group" aria-label="课程列表">
                    <button aria-pressed={listMode==='catalog'} onClick={()=>setListMode('catalog')}>教学班</button>
                    <button aria-pressed={listMode==='plan'} onClick={()=>{setListMode('plan');setTarget(null);setQuery('')}}>方案课程 <small>{plan.length}</small></button>
                </div>
                {listMode==='catalog' && <>
                    <label className="planner-search"><Icon name="search"/><input ref={search} aria-label="搜索教学班" placeholder="课名、课号或教师" value={query}
                        onChange={e=>{setQuery(e.target.value);setLimit(40)}}/></label>
                    {target && <div className="planner-course-focus" data-tone={courseTone(target.course)}>
                        <div><strong>{target.name}</strong><small>{results.length} 个教学班</small></div>
                        <button className="icon-button" aria-label="取消同课程筛选" onClick={()=>setTarget(null)}><Icon name="close"/></button>
                        {plan.some(l=>l.course===target.course) && <div className="planner-focus-actions">
                            <button disabled={disabled} aria-pressed={ui.pinned.includes(target.course)} onClick={()=>pin(target)}><Icon name="pin"/>{ui.pinned.includes(target.course)?'已固定':'固定此课'}</button>
                            <button disabled={disabled} onClick={()=>commit(plan.filter(p=>p.course!==target.course))}>移出方案</button>
                        </div>}
                    </div>}
                </>}
                <div className="planner-results">
                    {listMode==='catalog' ? results.slice(0,limit).map(lesson=>{
                        const selected=plan.some(p=>p.id===lesson.id)
                        const blocked=plan.filter(p=>p.course!==lesson.course&&conflicts(lesson,p).length)
                        const locked=ui.pinned.includes(lesson.course)&&plan.some(p=>p.course===lesson.course&&p.id!==lesson.id)
                        return <article key={lesson.id} data-lesson-id={lesson.id} data-tone={courseTone(lesson.course)}
                            className={selected?'is-in-plan':''} onPointerDown={event=>startDrag(event,lesson)}>
                            <div className="planner-card-head"><strong>{lesson.name}</strong><Icon name={selected?'check':'grip'}/></div>
                            <small>{[lesson.code,lesson.teacher].filter(Boolean).join(' · ')}</small>
                            {enrollment(lesson) && <div className="planner-enrollment">
                                <span>当前选课 {enrollment(lesson)!.current === undefined ? '暂不可用' : `${enrollment(lesson)!.current} 人`}{lesson.capacity === undefined ? '' : ` / 可选 ${lesson.capacity} 人`}</span>
                                {enrollment(lesson)!.probability !== null && <b>预计成功率 {Math.round(enrollment(lesson)!.probability! * 100)}%</b>}
                            </div>}
                            <div className="planner-card-times">{lesson.meetings.map((m,i)=><span key={i}>{meetingTime(m)} <small>{weekText(m.weeks)}</small></span>)}</div>
                            {lesson.incomplete && <small className="planner-warn">时间待核对</small>}
                            <div className="planner-card-bottom"><small className={blocked.length?'planner-warn':''}>{selected?'方案中':blocked.length?'涉及 '+blocked.length+' 门课程':'无时间冲突'}</small>
                                <button disabled={selected||disabled||locked} onClick={()=>apply(lesson)}>{selected?'已选':plan.some(p=>p.course===lesson.course)?'换到此班':'加入'}</button></div>
                        </article>
                    }) : plan.map(lesson=><article key={lesson.id} className="planner-plan-row" data-tone={courseTone(lesson.course)}>
                        <div className="planner-card-head"><strong>{lesson.name}</strong>{ui.pinned.includes(lesson.course)&&<Icon name="pin"/>}</div>
                        <small>{lesson.code} {lesson.teacher}</small>
                        <div className="planner-plan-actions"><button onClick={()=>alternatives(lesson)}>换班</button>
                            <button aria-pressed={ui.pinned.includes(lesson.course)} disabled={disabled} onClick={()=>pin(lesson)}>{ui.pinned.includes(lesson.course)?'取消固定':'固定'}</button>
                            <button disabled={disabled} onClick={()=>commit(plan.filter(p=>p.id!==lesson.id))}>移除</button></div>
                    </article>)}
                    {listMode==='catalog'&&results.length>limit && <button className="secondary-button planner-load" onClick={()=>setLimit(limit+40)}>更多教学班</button>}
                    {listMode==='catalog'&&!results.length && <div className="planner-list-empty"><Icon name="search"/><p>{batch?.lessons.length?'没有匹配的教学班':'同步后查看本批次教学班'}</p></div>}
                    {listMode==='plan'&&!plan.length && <p className="planner-list-empty">从教学班加入课程</p>}
                </div>
            </section>
            <section className="planner-schedule">
                <div className="planner-toolbar"><div className="planner-schedule-title"><h2>方案课表</h2>
                    <small>{plan.length} 门课<span>·</span>{overlaps.length?'有 '+overlaps.length+' 处冲突':'时间无冲突'}</small></div>
                    <select aria-label="课表教学周" value={visibleWeek} onChange={e=>{endDrag(true);setWeek(Number(e.target.value))}}><option value={0}>全部周次</option>{weeks.map(w=><option key={w} value={w}>第 {w} 周</option>)}</select>
                    <button aria-label="撤销调课" title="撤销上次调整" disabled={!undo.length||disabled} className="planner-undo" onClick={()=>{
                        save(undo[undo.length-1]);setUndo(undo.slice(0,-1));setLastChange(null);setMessage('');setFailedChoice(null)
                    }}><Icon name="reset"/>撤销</button>
                </div>
                <div className={'planner-feedback'+(drag?' has-drag':'')} role="status">
                    <span>{solving?'正在寻找连带换班方案…':drag?(hover?'松开放入 '+hover.name+' · '+hover.code:'拖到虚线框内，Esc 取消'):'拖动课表中的课程，查看可换时间'}</span>
                    {overlaps.length>0 && !drag && <button className="planner-solve" disabled={disabled} onClick={()=>apply(null)}><Icon name="sparkles"/>自动调课</button>}
                </div>
                {(message||changes.length>0) && <div className={'planner-adjustment'+(message?' is-warning':'')} role={message?'alert':'status'}>
                    {message ? <><span>{message}</span>{failedChoice&&<button disabled={disabled} onClick={()=>commit(addToPlan(plan,failedChoice))}>仅换这门，手动处理冲突</button>}</> :
                        <><Icon name="check"/><span>已调整 {changes.length} 门课</span><span className="planner-change-names">{changes.map(l=>l.name).join('、')}</span></>}
                    <button className="planner-dismiss" aria-label="关闭调整提示" onClick={()=>{setLastChange(null);setMessage('');setFailedChoice(null)}}><Icon name="close"/></button>
                </div>}
                {overlaps.length>0 && !drag && <div className="planner-conflicts">{overlaps.slice(0,3).map(({a,b,day,start,end,weeks:ws,uncertain},i)=><div className="planner-conflict" key={i}>
                    <span>{when(day,start,end)} · {weekText(ws)}{uncertain?'，周次待核对':''}</span>
                    <span>{[a,b].map(l=><button key={l.id} onClick={()=>alternatives(l)}>{l.name} · 换班</button>)}</span>
                </div>)}</div>}
                <div className="planner-grid-wrap">
                    <ScheduleBoard plan={plan} week={visibleWeek} pinned={ui.pinned} selected={target?.course} choices={choices} hover={hover}
                        dragging={drag?.lesson.course} disabled={disabled} onSelect={alternatives} onDragStart={startDrag} gridRef={grid}/>
                    {!plan.length && <div className="planner-board-empty"><Icon name="calendar"/><strong>排好下一份课表</strong><span>同步后，拖动教学班到课表预演。</span>
                        <button className="primary-button" disabled={disabled} onClick={sync}>同步学校选课</button></div>}
                </div>
                {plan.some(l=>l.incomplete||l.meetings.some(m=>!m.weeks.length)) && <div className="planner-unknown">{plan.filter(l=>l.incomplete||l.meetings.some(m=>!m.weeks.length)).map(l=><button key={l.id} onClick={()=>alternatives(l)}>{l.name} · 时间待核对</button>)}</div>}
            </section>
        </div>
        {teacherChoices && <div className="planner-choice-backdrop" role="presentation" onPointerDown={()=>setTeacherChoices(null)}>
            <div className="planner-choice-dialog" role="dialog" aria-modal="true" aria-labelledby="planner-choice-title" onPointerDown={event=>event.stopPropagation()}>
                <div className="planner-choice-head"><div><h2 id="planner-choice-title">选择任课教师</h2><p>这个时间有多个教学班，请选择要换到的教师。</p></div>
                    <button className="icon-button" aria-label="取消选择" onClick={()=>setTeacherChoices(null)}><Icon name="close"/></button></div>
                <div className="planner-choice-list">{teacherChoices.options.map(option=>{
                    const stats=enrollment(option)
                    return <button type="button" className="planner-choice-option" key={option.id} onClick={()=>{setTeacherChoices(null);apply(option)}}>
                        <strong>{option.teacher || '教师信息待定'}</strong><span>{[option.code,option.meetings.map(meetingTime).join('、')].filter(Boolean).join(' · ')}</span>
                        {stats && <small>当前选课 {stats.current === undefined ? '暂不可用' : `${stats.current} 人`}{option.capacity === undefined ? '' : `，容量 ${option.capacity} 人`}{stats.probability === null ? '' : `，预计成功率 ${Math.round(stats.probability * 100)}%`}</small>}
                    </button>
                })}</div>
                <button type="button" className="secondary-button planner-choice-cancel" onClick={()=>setTeacherChoices(null)}>取消</button>
            </div>
        </div>}
        {drag && <div className="planner-drag-ghost" data-tone={courseTone(drag.lesson.course)} aria-hidden="true"><Icon name="grip"/><strong>{drag.lesson.name}</strong><small>{hover?[hover.code,hover.teacher].filter(Boolean).join(' · '):'选择可换时间'}</small></div>}
    </section>
}
