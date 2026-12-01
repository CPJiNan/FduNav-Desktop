import {useLayoutEffect, useRef, type CSSProperties, type PointerEvent} from 'react'
import {courseStartTimes} from '../../../src/shared/timetable'
import {weekText, type Lesson, type Meeting} from '../../../src/shared/course-planner'
import {Icon} from '../../../src/renderer/src/Icon'

export const rowHeight = 48
export const weekdays = ['一','二','三','四','五','六','日']
export const meetingTime = (m: Meeting) => '周'+weekdays[m.day-1]+' '+m.start+(m.start===m.end?'':'–'+m.end)+'节'
interface Card {lesson: Lesson; meeting: Meeting; index: number; lane: number; lanes: number}

function cardsFor(plan: Lesson[], week: number): Card[] {
    const cards: Card[] = []
    for (const lesson of plan) lesson.meetings.forEach((meeting,index)=>{
        if (!week || !meeting.weeks.length || meeting.weeks.includes(week)) cards.push({lesson,meeting,index,lane:0,lanes:1})
    })
    for (let day=1;day<=7;day++) {
        const sorted=cards.filter(c=>c.meeting.day===day).sort((a,b)=>a.meeting.start-b.meeting.start||a.meeting.end-b.meeting.end)
        let group: Card[] = [], end=0
        const finish=()=>{
            const ends: number[] = []
            for (const card of group) {
                const free=ends.findIndex(value=>value<card.meeting.start)
                card.lane=free<0?ends.length:free
                ends[card.lane]=card.meeting.end
            }
            for (const card of group) card.lanes=ends.length
        }
        for (const card of sorted) {
            if (group.length && card.meeting.start>end) {finish();group=[];end=0}
            group.push(card);end=Math.max(end,card.meeting.end)
        }
        finish()
    }
    return cards
}

export function courseTone(course: string) {
    let hash=0
    for (const char of course) hash=(hash*31+char.codePointAt(0)!)|0
    return Math.abs(hash)%6
}

export function ScheduleBoard({plan,week,pinned,selected,choices,hover,dragging,disabled,onSelect,onDragStart,gridRef}: {
    plan: Lesson[]; week: number; pinned: string[]; selected?: string; choices: Lesson[]; hover: Lesson | null;
    dragging?: string; disabled: boolean; onSelect: (lesson: Lesson)=>void;
    onDragStart: (event: PointerEvent<HTMLElement>, lesson: Lesson, meeting: Meeting)=>void;
    gridRef: {current: HTMLDivElement | null}
}) {
    const previous=useRef(new Map<string,{left:number;top:number}>())
    useLayoutEffect(()=>{
        const next=new Map<string,{left:number;top:number}>()
        for (const node of gridRef.current?.querySelectorAll<HTMLElement>('[data-block-key]') ?? []) {
            const key=node.dataset.blockKey!, position={left:node.offsetLeft,top:node.offsetTop}, old=previous.current.get(key)
            next.set(key,position)
            if (!old || matchMedia('(prefers-reduced-motion: reduce)').matches) continue
            const x=old.left-position.left,y=old.top-position.top
            if (x || y) {
                for (const animation of node.getAnimations()) animation.cancel()
                node.animate([{transform:`translate(${x}px,${y}px)`},{transform:'translate(0,0)'}],{duration:260,easing:'cubic-bezier(.2,.8,.2,1)'})
            }
        }
        previous.current=next
    },[plan,week,gridRef])
    const cards=cardsFor(plan,week)
    return <div className="planner-calendar" aria-label="每周方案课表">
        <div className="planner-day-head"><span/>{weekdays.map(d=><span key={d}>周{d}</span>)}</div>
        <div ref={gridRef} className="planner-week-grid">
            {Array.from({length:15},(_,i)=><div key={i} className="planner-grid-row" style={{top:i*rowHeight}}>
                <span className="planner-period"><b>{i+1}</b><small>{courseStartTimes[i]}</small></span>
                {weekdays.map((d,index)=><span key={d} data-slot-day={index+1} data-slot-unit={i+1}/>)}</div>)}
            {choices.flatMap(l=>l.meetings.map((m,i)=>{
                if (week && m.weeks.length && !m.weeks.includes(week)) return null
                return <div key={l.id+':'+i} className={'planner-drop-slot'+(hover?.id===l.id?' is-hover':'')} style={blockStyle(m,0,1)}>
                    <span>{hover?.id===l.id?'松开换班':l.code || '可换时间'}</span>
                </div>
            }))}
            {cards.map(({lesson,meeting,index,lane,lanes})=><button type="button" key={lesson.course+':'+index}
                data-block-key={lesson.course+':'+index} data-lesson-id={lesson.id} data-tone={courseTone(lesson.course)}
                data-pinned={pinned.includes(lesson.course)}
                className={'planner-course-block'+(selected===lesson.course?' is-selected':'')+(dragging===lesson.course?' is-dragging':'')}
                style={blockStyle(meeting,lane,lanes)} aria-label={lesson.name+' '+meetingTime(meeting)}
                title={[lesson.name,lesson.code,lesson.teacher,meetingTime(meeting),weekText(meeting.weeks),meeting.room].filter(Boolean).join(' · ')}
                onPointerDown={e=>{if(!disabled&&!pinned.includes(lesson.course))onDragStart(e,lesson,meeting)}}
                onClick={()=>onSelect(lesson)}>
                <strong>{lesson.name}</strong><small>{lesson.teacher || lesson.code}</small>
                {meeting.end-meeting.start>=2 && <small>{meeting.room || weekText(meeting.weeks)}</small>}
                {pinned.includes(lesson.course)&&<span className="planner-block-pin" title="已固定"><Icon name="pin"/></span>}
            </button>)}
        </div>
    </div>
}

function blockStyle(m: Meeting,lane:number,lanes:number): CSSProperties {
    const fraction=(m.day-1+lane/lanes)/7
    return {top:(m.start-1)*rowHeight+3,height:(m.end-m.start+1)*rowHeight-6,
        left:`calc(${fraction*100}% + ${42*(1-fraction)}px + 3px)`,width:`calc((100% - 42px) / ${7*lanes} - 6px)`}
}
