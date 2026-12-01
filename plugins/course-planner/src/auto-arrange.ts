import {addToPlan, conflicts, type Lesson} from '../../../src/shared/course-planner.ts'

export interface ArrangeInput { plan: Lesson[]; catalog: Lesson[]; candidate: Lesson | null; pinned: string[]; maxStates?: number }
export interface ArrangeResult { status: 'solved' | 'blocked' | 'limited'; plan: Lesson[]; explored: number }
interface State { plan: Lesson[]; changed: number; pairs: [number, number][] }

function clashPairs(plan: Lesson[]): [number, number][] {
    const pairs: [number, number][] = []
    for (let i=0; i<plan.length; i++) for (let j=i+1; j<plan.length; j++) {
        if (conflicts(plan[i],plan[j]).length) pairs.push([i,j])
    }
    return pairs
}

// The frontier favours fewer changed classes, then fewer remaining conflicts.
class Frontier {
    private items: State[] = []
    private before(a: State, b: State) { return a.changed < b.changed || (a.changed === b.changed && a.pairs.length < b.pairs.length) }
    push(state: State) {
        let index = this.items.length
        this.items.push(state)
        while (index > 0) {
            const parent = Math.floor((index-1)/2)
            if (!this.before(state,this.items[parent])) break
            this.items[index] = this.items[parent]
            index = parent
        }
        this.items[index] = state
    }
    pop() {
        const first = this.items[0], last = this.items.pop()
        if (this.items.length && last) {
            let index=0
            while (index*2+1 < this.items.length) {
                let child=index*2+1
                if (child+1<this.items.length && this.before(this.items[child+1],this.items[child])) child++
                if (!this.before(this.items[child],last)) break
                this.items[index]=this.items[child]
                index=child
            }
            this.items[index]=last
        }
        return first
    }
}

export function arrangeCourses({plan,catalog,candidate,pinned,maxStates=12000}: ArrangeInput): ArrangeResult {
    const original = new Map(plan.map(l=>[l.course,l.id]))
    const fixed = new Set(pinned)
    if (candidate && fixed.has(candidate.course) && original.get(candidate.course)!==candidate.id) return {status:'blocked',plan,explored:0}
    if (candidate) fixed.add(candidate.course)
    const initial = candidate ? addToPlan(plan,candidate) : plan
    const options = new Map<string,Lesson[]>()
    for (const lesson of catalog) {
        if (lesson.incomplete || !lesson.meetings.length || lesson.meetings.some(m=>!m.weeks.length)) continue
        const choices = options.get(lesson.course) ?? []
        if (!choices.some(l=>l.id===lesson.id)) choices.push(lesson)
        options.set(lesson.course,choices)
    }
    const frontier = new Frontier(), visited = new Set<string>()
    let limited = false, explored = 0
    function offer(next: Lesson[]) {
        const key = JSON.stringify(next.map(l=>l.id))
        if (visited.has(key)) return
        if (visited.size>=maxStates) {limited=true;return}
        visited.add(key)
        frontier.push({plan:next,changed:next.filter(l=>original.get(l.course)!==l.id).length,pairs:clashPairs(next)})
    }
    offer(initial)
    for (let state = frontier.pop(); state; state = frontier.pop()) {
        explored++
        if (!state.pairs.length) return {status:'solved',plan:state.plan,explored}
        // Every conflict-free completion must change at least one member of this pair.
        const pair = state.pairs[0]
        for (const index of pair) {
            const current = state.plan[index]
            if (fixed.has(current.course)) continue
            for (const lesson of options.get(current.course) ?? []) {
                if (lesson.id===current.id || state.plan.some(other=>fixed.has(other.course) && other.course!==lesson.course && conflicts(lesson,other).length)) continue
                const next = state.plan.slice()
                next[index] = lesson
                offer(next)
            }
        }
    }
    return {status:limited?'limited':'blocked',plan,explored}
}
