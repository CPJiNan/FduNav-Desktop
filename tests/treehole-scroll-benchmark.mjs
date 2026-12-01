import assert from 'node:assert/strict'
import http from 'node:http'
import {readFile, mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import {spawn} from 'node:child_process'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'

// Run after npm run build. Only synthetic campus posts enter this temporary profile.
async function inBrowser() {
    const sleep = ms => new Promise(r => setTimeout(r, ms))
    const wait = async f => {
        for(let i=0;i<600;i++){ if(f()) return; await sleep(10) }
        throw Error('Timed out waiting for '+f)
    }
    const posts=Array.from({length:1000},(_,i)=>({id:i+1,created:new Date(Date.now()-i*60000).toISOString(),tags:i%7===0?['选课']:i%3?['生活']:[],
        views:i%60,replies:i%8,first:{id:i+1,author:'甲',text:'校园模拟面试准备和实习简历 '+i},last:null}))
    let pass=0, encodes=0, runs=0, gate, pending=0
    window.research={
        posts:async cursor=>{await sleep(20);const i=Number(cursor??0);return {ok:true,data:{items:posts.slice(i,i+10),next:i+10<1000?String(i+10):null}}},
        searchCandidates:async(query,accurate,offset,endTime)=>{
            await gate
            if(query!=='求职') return {ok:true,data:{items:[],next:null}}
            if(!accurate && !endTime)throw Error('Missing archive cutoff')
            const old={...posts[0],id:10001,views:1800,replies:100,created:'2024-05-10T12:00:00Z'}
            return {ok:true,data:{items:[old],next:null}}
        },
        floors:async id=>({ok:true,data:{items:[{id,author:'甲',text:'主楼',created:posts[0].created,number:0,
            quote:{author:'洞主',text:'原文中的洞主保留'}}],next:null}}),
        scorePosts:async (posts,interests)=>{
            encodes++;pending++
            try{
                await gate
                const response=await fetch('/scores',{method:'POST',body:JSON.stringify({posts,interests})})
                const result=await response.json()
                if(result.error) throw Error(result.error)
                runs+=result.bodyRuns
                return {ok:true,data:result}
            }finally{ pending-- }
        }
    }
    const q=s=>document.querySelector(s), ids=()=>[...document.querySelectorAll('.hole-preview .hole-meta>span:first-child')].map(el=>el.textContent)
    localStorage.setItem('fdunav:treehole:v1:',JSON.stringify({tags:['求职'],excluded:[]}))
    const measurements=[]
    try{
        await wait(()=>q('[title="树洞"]'))
        for(pass=0;pass<2;pass++){
            let release
            gate=new Promise(r=>{release=r})
            encodes=0;runs=0
            const start=performance.now()
            q('[title="树洞"]').click()
            await wait(()=>ids().length>=10)
            const firstMs=Math.round(performance.now()-start)
            q('.hole-tools button:last-child').click()
            await wait(()=>encodes>0)
            await wait(()=>q('.hole-monitor [data-state="scoring"]'))
            if(!q('.hole-chart-axis').textContent.includes('0/10')) throw Error('Missing first delivery coverage')
            await wait(()=>q('.hole-tag-ranking')?.textContent.includes('求职面试'))
            q('.hole-tag-window button:last-child').click()
            await wait(()=>q('.hole-tag-ranking')?.textContent.includes('求职面试10 篇 · 100%'))
            if(q('.hole-tag-ranking').textContent.includes('生活')) throw Error('Generic tag included')
            q('.hole-tag-window button:first-child').click()
            await wait(()=>q('.hole-tag-ranking')?.textContent.includes('求职面试'))
            const times=[]
            for(let step=0;step<5;step++){
                const before=ids(),scroll=q('.hole-scroll'),t=performance.now()
                scroll.scrollTop=scroll.scrollHeight
                await wait(()=>ids().length>before.length)
                times.push(Math.round(performance.now()-t))
                if(before.some((id,i)=>ids()[i]!==id))throw Error('Previously displayed posts moved')
                if(!step)release()
                await sleep(200)
            }
            await sleep(500);await wait(()=>!pending)
            if(ids().filter(id=>id==='#10001').length!==1)throw Error('Search-only post missing or duplicated')
            await wait(()=>q('.hole-monitor [data-state="ready"]'))
            if(q('.hole-coverage').children.length<6) throw Error('Missing delivery history')
            if(q('.hole-monitor').textContent.includes('undefined')) throw Error('Missing worker counters')
            q('.hole-preview').click()
            await wait(()=>q('.hole-author small'))
            if(q('.hole-author small').textContent!=='DZ' || q('blockquote strong').textContent!=='DZ' ||
                !q('blockquote span').textContent.includes('洞主')) throw Error('Author presentation mismatch')
            q('.hole-back').click()
            await wait(()=>q('.hole-monitor')?.textContent.includes((pass+1)+' / 15 次'))
            q('.hole-modes button:last-child').click()
            await wait(()=>q('.hole-monitor p')?.textContent.includes('发布时间'))
            const courses=[...document.querySelectorAll('.hole-sections button')].find(b=>b.textContent==='选课')
            courses.click()
            const inCourses=()=>ids().length>0 && ids().every(id=>(Number(id.slice(1))-1)%7===0)
            await wait(inCourses)
            const n=ids().length
            q('.hole-scroll').scrollTop=q('.hole-scroll').scrollHeight
            await wait(()=>ids().length>n)
            if(!inCourses())throw Error('Unrelated posts appeared after scrolling a section')
            measurements.push({firstMs,appendMs:times,bodyRuns:runs})
            const addSection = async name => {
                q('[aria-label="添加专区"]').click()
                await wait(()=>q('input[aria-label="专区名称"]'))
                const input=q('input[aria-label="专区名称"]')
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,name)
                input.dispatchEvent(new Event('input',{bubbles:true}))
                await wait(()=>!q('.hole-section-form .primary-button').disabled)
                q('.hole-section-form .primary-button').click()
                await wait(()=>!q('.hole-section-form'))
            }
            const custom = () => [...document.querySelectorAll('.hole-sections button')].filter(b=>b.textContent==='求职')
            if(!pass) {
                await addSection('求职')
                await wait(()=>custom()[0]?.getAttribute('aria-pressed')==='true' && ids().some(id=>(Number(id.slice(1))-1)%7!==0))
                await addSection('  求职 ')
                if(custom().length!==1)throw Error('Duplicate section created')
                await addSection('校园')
            } else if(custom().length!==1 || !q('.hole-sections button[title="校园"]')) throw Error('Custom sections were not restored')
            q('[title="聊天"]').click()
            await wait(()=>!q('.treehole'))
            if(!pass)await fetch('/prewarm')
        }
        await fetch('/done',{method:'POST',body:JSON.stringify(measurements)})
    }catch(e){await fetch('/done',{method:'POST',body:JSON.stringify({error:String(e)})})}
}
const dir=await mkdtemp(join(tmpdir(),'fdunav-body-ui-'))
const worker=new Worker(resolve('resources/treehole-encoder/encoder.cjs'),{workerData:{cache:join(dir,'test.sqlite'),runtime:createRequire(import.meta.url).resolve('onnxruntime-node')}})
let done,seq=0
const result=new Promise(r=>{done=r})
const requests=new Map()
worker.on('message',r=>{requests.get(r.id)?.(r);requests.delete(r.id)})
function score(payload){return new Promise(resolve=>{requests.set(++seq,resolve);worker.postMessage({id:seq,owner:'ui',...payload})})}
const server=http.createServer(async(req,res)=>{
    try {
        let body=''
        for await(const chunk of req)body+=chunk
        if(req.url==='/scores'){const r=await score(JSON.parse(body));res.end(JSON.stringify(r.result??r));return}
        if(req.url==='/prewarm'){
            for(let i=0;i<1000;i+=30)await score({interests:['求职'],posts:Array.from({length:Math.min(30,1000-i)},(_,j)=>({id:i+j+1,tags:[],body:'校园模拟面试准备和实习简历 '+(i+j)}))})
            res.end();return
        }
        if(req.url==='/done'){res.end();done(JSON.parse(body));return}
        const p=req.url==='/'?'index.html':req.url
        const bytes=await readFile(join('out/renderer',p))
        res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html;charset=utf-8')
        res.end(req.url==='/'?bytes.toString().replace('</body>','<script>('+inBrowser.toString()+')()</script></body>'):bytes)
    }catch{res.writeHead(404).end()}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const browser=spawn(process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless','--disable-gpu','--window-size=1200,800','--user-data-dir='+join(dir,'chrome'),'http://127.0.0.1:'+server.address().port],{stdio:'ignore'})
browser.on('error',error=>done({error:String(error)}))
const timeout=setTimeout(()=>done({error:'Test timeout'}),90000)
try{const stats=await result;assert(!stats.error,stats.error);assert(stats[0].bodyRuns>0);assert.equal(stats[1].bodyRuns,0);console.log(JSON.stringify(stats))}
finally{clearTimeout(timeout);browser.kill();server.closeAllConnections();server.close();await worker.terminate()}
