// Run after npm run build with electron tests/course-planner-electron.cjs.
const {app,BrowserWindow} = require('electron')
const {join} = require('node:path')
const {mkdtempSync} = require('node:fs')
const {tmpdir} = require('node:os')
const assert = require('node:assert/strict')
app.setPath('userData',mkdtempSync(join(tmpdir(),'fdunav-planner-')))
app.whenReady().then(async()=>{
    const {parseLessons}=await import('../src/main/course-planner-data.ts')
    const {conflicts}=await import('../src/shared/course-planner.ts')
    const rows=['甲','甲','乙','乙'].map((name,i)=>({id:i+1,course:{id:name,nameZh:name},code:'L'+i,
        teachers:[{nameZh:'任课教师'}],scheduleGroups:[{default:true,schedules:[
            {weekday:1,startUnit:[1,2,2,3][i],endUnit:[1,2,2,3][i],weekIndices:[1,3],room:'A'}]}]}))
    const lessons=parseLessons(rows,false)
    const second=lessons[1], other=lessons[2]
    assert.equal(conflicts(second,other).length,1)
    assert.equal(conflicts(second,{...other,meetings:[{...other.meetings[0],weeks:[2,4]}]}).length,0)
    assert.equal(conflicts(second,{...other,meetings:[{...other.meetings[0],weeks:[]} ]})[0].uncertain,true)
    const batch={id:'s1',label:'春季测试批次',lessons,selected:[lessons[0],lessons[2]]}
    const w=new BrowserWindow({show:false,width:1200,height:850})
    await w.loadFile(join(__dirname,'../out/renderer/index.html'))
    const exercise=async function(batch){
        const wait=async check=>{for(let i=0;i<160;i++){if(check())return;await new Promise(r=>setTimeout(r,25))}throw Error('Timed out: '+check)}
        const q=s=>document.querySelector(s), cards=()=>[...document.querySelectorAll('.planner-results article')]
        window.timetable={cached:async()=>({ok:true,data:null}),courseBatch:async()=>({ok:true,data:batch})}
        q('[title="选课助手"]').click()
        await wait(()=>q('.course-planner header button'))
        q('.course-planner header button').click()
        await wait(()=>cards().length===4)
        cards()[1].querySelector('button').click()
        await wait(()=>q('.planner-conflict'))
        ;[...document.querySelectorAll('.planner-conflict button')].find(b=>b.textContent.startsWith('乙')).click()
        await wait(()=>cards().length===2)
        cards()[1].querySelector('button').click()
        await wait(()=>!q('.planner-conflict'))
        q('.planner-toolbar button').click()
        await wait(()=>q('.planner-conflict'))
        q('[title="树洞"]').click()
        await wait(()=>!q('.course-planner'))
        q('[title="选课助手"]').click()
        await wait(()=>q('.planner-conflict'))
        return [...document.querySelectorAll('.planner-plan-row')].map(r=>r.textContent)
    }
    const result=await w.webContents.executeJavaScript('('+exercise.toString()+')('+JSON.stringify(batch)+')')
    assert.equal(result.length,2)
    console.log('Two-step swap, disjoint weeks, unknown weeks, undo and restored draft passed.')
    app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
