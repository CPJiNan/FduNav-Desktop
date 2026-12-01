import assert from 'node:assert/strict'
import {arrangeCourses} from '../plugins/course-planner/src/auto-arrange.ts'
import {conflicts, mergeMeetings} from '../src/shared/course-planner.ts'

const lesson = (course,id,unit,weeks=[1,3]) => ({course,id,name:course,code:id,teacher:'教师',incomplete:false,
    meetings:[{day:1,start:unit,end:unit,weeks,room:'A'}]})
const a=lesson('a','a1',1), a2=lesson('a','a2',2)
const b=lesson('b','b1',2), b2=lesson('b','b2',3)
const c=lesson('c','c1',3), c2=lesson('c','c2',4)
const catalog=[a,a2,b,b2,c,c2], plan=[a,b,c]
assert.deepEqual(mergeMeetings([
    {day:1,start:1,end:2,weeks:[1],room:'A'},
    {day:1,start:1,end:2,weeks:[3],room:'A'},
    {day:1,start:3,end:3,weeks:[1,3],room:'A'}
]),[{day:1,start:1,end:3,weeks:[1,3],room:'A'}])
assert.equal(mergeMeetings([{day:1,start:1,end:2,weeks:[1],room:'A'},{day:1,start:1,end:2,weeks:[3],room:'B'}]).length,2)
const solve = pinned => arrangeCourses({plan,catalog,candidate:a2,pinned})
const result=solve([])
assert.equal(result.status,'solved')
assert.deepEqual(result.plan.map(l=>l.id).sort(),['a2','b2','c2'])
assert.deepEqual(plan.map(l=>l.id),['a1','b1','c1'])
assert.equal(solve(['c']).status,'blocked')
assert.equal(solve(['a']).status,'blocked')
assert.equal(arrangeCourses({plan,catalog,candidate:a2,pinned:[],maxStates:1}).status,'limited')
assert.equal(arrangeCourses({plan:[a,lesson('b','even',2,[2,4])],catalog,candidate:a2,pinned:[]}).status,'solved')
const missing={...b2,meetings:[{...b2.meetings[0],weeks:[]}]}
assert.equal(arrangeCourses({plan:[a,b],catalog:[a,a2,b,missing],candidate:a2,pinned:[]}).status,'blocked')
const several={...a2,meetings:[...a2.meetings,{day:2,start:3,end:4,weeks:[1,3],room:'B'}]}
assert.equal(arrangeCourses({plan:[a,b,lesson('z','z1',5)],catalog:[a,several,b,b2],candidate:several,pinned:[]}).status,'solved')
for(let seed=0;seed<40;seed++) {
    const classes=Array.from({length:4},(_,i)=>Array.from({length:3},(_,j)=>lesson('c'+i,'c'+i+'-'+j,(seed*(i+1)+j*2+i)%6+1))).flat()
    const selected=classes.filter((_,i)=>i%3===0), requested=classes[1]
    let possible=false
    for(const b of classes.slice(3,6))for(const c of classes.slice(6,9))for(const d of classes.slice(9,12)) {
        const row=[requested,b,c,d]
        if(!row.some((a,i)=>row.slice(i+1).some(b=>conflicts(a,b).length)))possible=true
    }
    const response=arrangeCourses({plan:selected,catalog:classes,candidate:requested,pinned:[]})
    assert.equal(response.status==='solved',possible,'fixture '+seed)
    if(possible)assert.equal(response.plan.length,selected.length)
}
console.log('Three-course chain, pins, budgets, odd/even weeks, unknown weeks, multiple meetings and 40 brute-force comparisons passed.')
