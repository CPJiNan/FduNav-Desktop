// Bundle with rolldown (external electron, platform node), then run with Electron.
import {app, BrowserWindow} from 'electron'
import {join} from 'node:path'
import {mkdtempSync} from 'node:fs'
import {mkdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {setTimeout as pause} from 'node:timers/promises'
import {createBusinessHandlers} from '../src/main/business-handlers'
import {registerPluginHandlers, registerPluginScheme} from '../src/main/plugins'
import {scoreTreeholePosts} from '../src/main/treehole-encoder'
import {PluginStore} from '../src/main/plugin-store'
import {migrateFeaturePlugins} from '../src/main/feature-plugin-migration'
import {parseLessons} from '../src/main/course-planner-data'

app.setAppPath(process.cwd())
app.setPath('userData',mkdtempSync(join(tmpdir(),'fdunav-feature-plugins-')))
registerPluginScheme()
const tree = 'local.fdunav.treehole', planner = 'local.fdunav.course-planner'
const timeout = setTimeout(()=>{console.error('Plugin test timed out');app.exit(1)},90000)
async function wait<T>(read:()=>T | Promise<T>): Promise<NonNullable<T>> {
    for (let i=0;i<200;i++) {
        const value = await read()
        if (value) return value as NonNullable<T>
        await pause(40)
    }
    throw Error('Timed out: '+read)
}

app.whenReady().then(async () => {
    const win = new BrowserWindow({show:false,width:1300,height:900,webPreferences:{
        preload:join(process.cwd(),'out/preload/index.js'),sandbox:true,contextIsolation:true
    }})
    const business=createBusinessHandlers(e=>e.sender===win.webContents,()=>null)
    const plugins=await registerPluginHandlers(business.register)
    plugins.attach(win)
    const success = <T>(data:T) => ({ok:true as const,data})
    business.register('account:state',()=>success({status:'signed-in',username:'fixture',lastLogin:null,message:''}))
    business.register('preferences:get-theme',()=>success('light'))
    business.register('preferences:get-messages',()=>success({identity:'student',gender:'male',department:'数学科学学院',
        educationLevel:'undergraduate',grade:2026,major:'数学',campus:'邯郸校区'}))
    business.register('settings:get-general',()=>success({launchAtLogin:false,launchAtLoginAvailable:false,closeAction:'tray',sidebar:[
        {id:'dashboard',enabled:true},{id:'chat',enabled:true}
    ]}))
    business.register('window:is-maximized',()=>success(false))
    for (const channel of ['mail:overview','campus-card:balance','library:crowding','weather:forecast','notices:list','todos:list','calendar:list']) {
        business.register(channel,()=>({ok:false,error:'测试中未启用此服务。'}))
    }
    business.register('notices:unread-state',()=>success({username:'fixture',unread:false}))
    business.register('notices:summary-queue',()=>success([]))
    const rows=['甲','甲','乙','乙'].map((name,i)=>({id:i+1,course:{id:name,nameZh:name},code:'L'+i,
        teachers:[{nameZh:'任课教师'}],scheduleGroups:[{default:true,schedules:[
            {weekday:1,startUnit:[1,2,2,3][i],endUnit:[1,2,2,3][i],weekIndices:[1,3],room:'A'}]}]}))
    const lessons=parseLessons(rows,false), batch={id:'fixture',label:'测试批次',lessons,selected:[lessons[0],lessons[2]]}
    business.register('timetable:cached',()=>success(null))
    business.register('timetable:course-batch',()=>success(batch))
    const posts=Array.from({length:100},(_,i)=>({id:i+1,created:new Date().toISOString(),tags:['生活'],views:60,replies:2,
        first:{id:i+1,author:'甲',text:'面试和实习简历 '+i,created:new Date().toISOString(),number:0,quote:null},last:null}))
    business.register('treehole:posts',(_e,before)=>{
        const offset=Number(before??0)
        return success({items:posts.slice(offset,offset+10),next:offset+10<100?String(offset+10):null})
    })
    business.register('treehole:score',async (_e,input)=>{
        const {posts,interests}=input as {posts:{id:number;body:string;tags:string[]}[];interests:string[]}
        try {return success(await scoreTreeholePosts('fixture',posts,interests))}
        catch (e) {return {ok:false,error:e instanceof Error ? e.message : '评分失败'}}
    })
    business.register('treehole:search-candidates',()=>success({items:[],next:null}))
    business.register('treehole:floors',()=>success({items:[posts[0].first],next:null}))
    const host=(code:string)=>win.webContents.executeJavaScript(code)
    const load=async () => {
        await win.loadFile(join(process.cwd(),'out/renderer/index.html'))
        await wait(()=>host("!!document.querySelector('[title=树洞]')"))
    }
    const frame=async (id:string) => wait(()=>win.webContents.mainFrame.framesInSubtree.find(f=>f.url.startsWith('fdunav-plugin://'+id+'/')))
    await load()
    // Seed the old host-origin keys. The plugin must migrate before rendering its page.
    await host(`localStorage.setItem('fdunav:treehole:v1:fixture',JSON.stringify({tags:['求职'],excluded:[]}));
        localStorage.setItem('fdunav:treehole:sections:v1:fixture',JSON.stringify(['旧专区']));
        localStorage.setItem('fdunav:course-planner:v1:fixture',${JSON.stringify(JSON.stringify(batch))});
        localStorage.setItem('fdunav:course-planner:v1:fixture:draft',${JSON.stringify(JSON.stringify({id:batch.id,lessons:[lessons[1],lessons[2]]}))});
        document.querySelector('[title=树洞]').click()`)
    const feed=await frame(tree)
    await wait(()=>feed.executeJavaScript("!!document.querySelector('.hole-preview')"))
    assert(await feed.executeJavaScript("!!document.querySelector('button[title=旧专区]')"))
    assert(await feed.executeJavaScript("[...document.querySelectorAll('.hole-options button[aria-pressed=true]')].some(b=>b.textContent==='求职')"))
    await feed.executeJavaScript("document.querySelector('.hole-preview').click()")
    await wait(()=>host("!!JSON.parse(localStorage.getItem('fdunav:plugin-data:local.fdunav.treehole:fdunav:treehole:clicks:v1:fixture')||'null')?.recent.length"))
    await host("document.querySelector('[title=选课助手]').click()")
    const course=await frame(planner)
    await wait(()=>course.executeJavaScript("!!document.querySelector('.planner-conflict')"))
    await course.executeJavaScript("[...document.querySelectorAll('.planner-conflict button')].find(b=>b.textContent.startsWith('乙')).click()")
    await wait(()=>course.executeJavaScript("document.querySelectorAll('.planner-results article').length===2"))
    await course.executeJavaScript("document.querySelectorAll('.planner-results article')[1].querySelector('button').click()")
    await wait(()=>course.executeJavaScript("!document.querySelector('.planner-conflict')"))
    await course.executeJavaScript("document.querySelector('.planner-toolbar button').click()")
    await wait(()=>course.executeJavaScript("!!document.querySelector('.planner-conflict')"))
    assert(await course.executeJavaScript("!!document.querySelector('.planner-course-block')"))
    assert(await course.executeJavaScript("!!document.querySelector('.planner-feedback')"))
    await course.executeJavaScript("document.querySelector('.planner-solve').click()")
    await wait(()=>course.executeJavaScript("!document.querySelector('.planner-conflict') && !!document.querySelector('.planner-course-block[data-lesson-id=\"1\"]')"))
    await pause(350)
    win.showInactive()
    await pause(200)
    win.webContents.debugger.attach('1.3')
    const area=await host("(()=>{const b=document.querySelector('iframe').getBoundingClientRect();return {x:b.x,y:b.y}})()")
    const points=await course.executeJavaScript(`(()=>{
        const b=document.querySelector('.planner-course-block[data-lesson-id="1"]').getBoundingClientRect();
        const g=document.querySelector('.planner-week-grid').getBoundingClientRect();
        return {x:b.left+15,y:b.top+14,dropX:g.left+60,dropY:g.top+48+14}
    })()`)
    await course.executeJavaScript("window.dragEvents=[];for(const type of ['pointerdown','pointermove','pointerup','pointercancel']) document.addEventListener(type,e=>window.dragEvents.push([type,e.target.className,e.clientX,e.clientY,e.button,e.pointerId]),true)")
    const mouse=async(type:string,x:number,y:number,buttons:number)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{
        type,x:area.x+x,y:area.y+y,button:type==='mouseMoved'?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1
    })
    await mouse('mouseMoved',points.x,points.y,0)
    await mouse('mousePressed',points.x,points.y,1)
    for(let i=1;i<=8;i++) {
        await mouse('mouseMoved',points.x+(points.dropX-points.x)*i/8,points.y+(points.dropY-points.y)*i/8,1)
        await pause(25)
    }
    try {await wait(()=>course.executeJavaScript("!!document.querySelector('.planner-drop-slot.is-hover')"))}
    catch(e) {
        console.error('Drag state',area,points,await host("({inert:document.querySelector('iframe').inert,hit:document.elementFromPoint("+(area.x+points.x)+","+(area.y+points.y)+")?.outerHTML?.slice(0,400)})"),await course.executeJavaScript("({events:window.dragEvents,drag:!!document.querySelector('.planner-drag-ghost'),message:document.querySelector('.planner-feedback').textContent,hit:document.elementFromPoint("+points.dropX+","+points.dropY+")?.outerHTML})"))
        throw e
    }
    await mouse('mouseReleased',points.dropX,points.dropY,0)
    await wait(()=>course.executeJavaScript("!!document.querySelector('.planner-course-block[data-lesson-id=\"2\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"4\"]') && !document.querySelector('.planner-conflict')"))
    await course.executeJavaScript("document.querySelector('[aria-label=撤销调课]').click()")
    await wait(()=>course.executeJavaScript("!!document.querySelector('.planner-course-block[data-lesson-id=\"1\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"3\"]')"))
    const visualLesson=(id:string,course:string,name:string,code:string,teacher:string,day:number,start:number,end:number)=>({
        id,course,name,code,teacher,incomplete:false,meetings:[{day,start,end,weeks:Array.from({length:16},(_,i)=>i+1),room:'H2108'}]
    })
    const visualLessons=[
        visualLesson('m1','math','高等数学 A','MATH130001.01','陈老师',1,1,3),
        visualLesson('m2','math','高等数学 A','MATH130001.02','李老师',2,3,5),
        visualLesson('e1','english','大学英语 III','ENGL110003.11','王老师',2,3,4),
        visualLesson('e2','english','大学英语 III','ENGL110003.12','刘老师',3,6,7),
        visualLesson('p1','physics','普通物理 A','PHYS130001.01','张老师',3,1,3),
        visualLesson('p2','physics','普通物理 A','PHYS130001.02','张老师',5,6,8),
        visualLesson('d1','data','数据结构','COMP130004.01','周老师',2,6,8),
        visualLesson('f1','pe','体育 · 羽毛球','PHED110010.03','黄老师',4,3,4),
        visualLesson('h1','history','中国近现代史纲要','HIST110002.02','吴老师',1,6,7),
        visualLesson('l1','linear','线性代数','MATH130002.01','赵老师',3,6,7),
        visualLesson('l2','linear','线性代数','MATH130002.02','孙老师',5,3,4)
    ]
    const visualPlan=visualLessons.filter(l=>['m1','e1','p1','d1','f1','h1','l1'].includes(l.id))
    visualLessons[0].meetings.push({...visualLessons[0].meetings[0],day:4,start:1,end:2})
    visualLessons[1].meetings.push({...visualLessons[1].meetings[0],day:4,start:7,end:8})
    const visualBatch={id:'visual',label:'2026–2027 学年第二学期',lessons:visualLessons,selected:visualPlan}
    await host(`localStorage.setItem('fdunav:plugin-data:local.fdunav.course-planner:fdunav:course-planner:v1:fixture',${JSON.stringify(JSON.stringify(visualBatch))});
        localStorage.setItem('fdunav:plugin-data:local.fdunav.course-planner:fdunav:course-planner:v1:fixture:draft',${JSON.stringify(JSON.stringify({id:'visual',lessons:visualPlan}))});
        document.querySelector('[title=树洞]').click()`)
    await frame(tree)
    await host("document.querySelector('[title=选课助手]').click()")
    const visual=await frame(planner)
    await wait(()=>visual.executeJavaScript("document.querySelectorAll('.planner-course-block').length===8"))
    await mkdir(join(process.cwd(),'.test-output'),{recursive:true})
    await pause(150)
    await writeFile(join(process.cwd(),'.test-output/planner-board.png'),(await win.webContents.capturePage()).toPNG())
    const visualPoints=await visual.executeJavaScript(`(()=>{
        const b=document.querySelector('.planner-course-block[data-lesson-id="m1"]').getBoundingClientRect();
        const g=document.querySelector('.planner-week-grid').getBoundingClientRect();
        return {x:b.left+20,y:b.top+16,dropX:g.left+42+(g.width-42)/7*1.4,dropY:g.top+48*2+16,top:g.top}
    })()`)
    await mouse('mouseMoved',visualPoints.x,visualPoints.y,0)
    await mouse('mousePressed',visualPoints.x,visualPoints.y,1)
    for(let i=1;i<=10;i++) {
        await mouse('mouseMoved',visualPoints.x+(visualPoints.dropX-visualPoints.x)*i/10,visualPoints.y+(visualPoints.dropY-visualPoints.y)*i/10,1)
        await pause(20)
    }
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-drop-slot.is-hover')"))
    await writeFile(join(process.cwd(),'.test-output/planner-drag.png'),(await win.webContents.capturePage()).toPNG())
    await mouse('mouseReleased',visualPoints.dropX,visualPoints.dropY,0)
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-course-block[data-lesson-id=\"m2\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"e2\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"l2\"]')"))
    assert.equal(await visual.executeJavaScript("document.querySelector('.planner-week-grid').getBoundingClientRect().top"),visualPoints.top,'Feedback must not shift the timetable')
    await pause(320)
    await writeFile(join(process.cwd(),'.test-output/planner-arranged.png'),(await win.webContents.capturePage()).toPNG())
    await visual.executeJavaScript("document.querySelector('[aria-label=撤销调课]').click()")
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-course-block[data-lesson-id=\"m1\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"e1\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"l1\"]')"))
    await pause(320)
    await visual.executeJavaScript("document.querySelector('.planner-course-block[data-lesson-id=\"e1\"]').click();")
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-focus-actions button')"))
    await visual.executeJavaScript("document.querySelector('.planner-focus-actions button').click()")
    await wait(()=>visual.executeJavaScript("document.querySelector('.planner-course-block[data-lesson-id=\"e1\"]').dataset.pinned==='true'"))
    await mouse('mouseMoved',visualPoints.x,visualPoints.y,0)
    await mouse('mousePressed',visualPoints.x,visualPoints.y,1)
    await mouse('mouseMoved',visualPoints.dropX,visualPoints.dropY,1)
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-drop-slot.is-hover')"))
    await mouse('mouseReleased',visualPoints.dropX,visualPoints.dropY,0)
    await wait(()=>visual.executeJavaScript("!!document.querySelector('.planner-adjustment[role=alert]')"))
    assert(await visual.executeJavaScript("!!document.querySelector('.planner-course-block[data-lesson-id=\"m1\"]') && !!document.querySelector('.planner-course-block[data-lesson-id=\"e1\"]')"),'Pinned classes must be retained')
    win.webContents.debugger.detach()
    win.hide()
    const disable=await business.call('plugins:set-enabled',{id:tree,enabled:false})
    assert(disable.ok)
    await win.loadFile(join(process.cwd(),'out/renderer/index.html'))
    await wait(()=>host("!!document.querySelector('[title=选课助手]')"))
    assert.equal(await host("!!document.querySelector('[title=树洞]')"),false)
    await assert.rejects(()=>scoreTreeholePosts('fixture',[{id:1,body:'面试',tags:[]}],['求职']))
    await business.call('plugins:set-enabled',{id:tree,enabled:true})
    await load()
    await host("document.querySelector('[title=树洞]').click()")
    const restored=await frame(tree)
    await wait(()=>restored.executeJavaScript("!!document.querySelector('button[title=旧专区]')"))
    await business.call('plugins:remove',tree)
    await business.call('plugins:remove',planner)
    const store=new PluginStore(join(app.getPath('userData'),'plugins'))
    await store.load()
    await migrateFeaturePlugins(store,join(process.cwd(),'resources/feature-plugins'),app.getPath('userData'))
    assert.equal(store.snapshot(false).installed.length,0,'Removed plugins must not be restored on restart')
    await business.call('plugins:install-directory',join(process.cwd(),'resources/feature-plugins/treehole'))
    await business.call('plugins:set-enabled',{id:tree,enabled:true})
    await load()
    await host("document.querySelector('[title=树洞]').click()")
    const reinstalled=await frame(tree)
    await wait(()=>reinstalled.executeJavaScript("!!document.querySelector('button[title=旧专区]')"))
    const js = (await import('node:fs/promises')).readFile
    const renderer=await js(join(process.cwd(),'out/renderer/index.html'),'utf8')
    assert(!renderer.includes('TreeholePage'))
    console.log('Real plugin bridge, native pointer drag, three-course worker adjustment, stable layout, pins, group undo, storage and plugin lifecycle passed.')
    clearTimeout(timeout);app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
