import {readDashboardLayout} from '../src/shared/dashboard-layout.ts'
import {fixtures} from './fixtures.mjs'

const params = new URLSearchParams(location.search || window.name)
const state = params.get('state') || 'normal'
const route = params.get('route') || 'page.dashboard'
const db = fixtures(state)
const {account, events, todos, notices, mail, mailAccount, updatedAt, chat, sources} = db
const listeners = new Map()
const emit = (key, value) => listeners.get(key)?.forEach(fn => fn({}, structuredClone(value)))
const ok = data => ({ok:true, data:structuredClone(data)})
const fail = error => ({ok:false,error})
const empty = state === 'empty'
const username = account.username
let theme = params.get('theme') || 'light'
let layout = null
let queue = state === 'busy' ? notices.map((n,i)=>({...n,id:String(i),status:['generating','queued','failed','completed'][i],error:i===2?'摘要超时':''})) : []
const profiles = empty ? [] : [{
    id: '4fb15936-6b49-49eb-ae28-5004707d91f1', name: '校园助手',
    baseUrl: db.llm.baseUrl, model: db.llm.model, responseLimitMiB: db.llm.responseLimitMiB, hasApiKey: true
}]
let activeProfileId = profiles[0]?.id ?? null
const memory = {username,enabled:true,items:[]}
const usage = n => ({requests: n, promptTokens: n*604, completionTokens: n*238, elapsedMs: n*1840, missingUsage: 0})
const accounts = empty ? [] : [mailAccount]
const connection = ({address,username,host,port,security}) => ({address,username,host,port,security})
const drafts = []
const sessions = new Map([[chat.sessionId, chat.turns]])
const unread = () => ({username,unread:notices.some(n=>!n.read)})
const market = empty ? [] : ['自习室余座','校车时刻表','校园活动'].map((name,i)=>({
    id:'demo-'+i,name,description:['查看附近教学楼的空闲教室','查看四校区班车发车时间','本周讲座与展览'][i],
    repo:'demo/campus-'+i,author:'校园开发组'
}))
const installed = market.slice(0,2).map((entry,i)=>({enabled:i===0,hasReadme:true,
    manifest:{...entry,version:'1.0.'+i,apiVersion:1,permissions:[]}}))
const plugins = {installed,application:null,safeMode:false,issues:[],navigateMain:{route,pluginId:''}}
const signedOut = {username:null,status:'signed-out',message:'',lastLogin:null}
if(state==='login') Object.assign(account,signedOut)
if(state==='expired') Object.assign(account,{status:'expired',message:'登录已过期，请重新登录。'})

export const argv = []
export const pluginBase = () => 'https://example.invalid'
export const contextBridge = {exposeInMainWorld(key, api){window[key]=api}}
export const ipcRenderer = {
    on(key, fn){
        if(!listeners.has(key)) listeners.set(key,new Set())
        listeners.get(key).add(fn)
    },
    removeListener(key, fn){listeners.get(key)?.delete(fn)},
    send(){},
    async invoke(key, input){
        if(key==='mail:open-link' && input==='https://libsrs.fudan.edu.cn/h5/index.html#/home'){
            window.open(input,'_blank','noopener,noreferrer')
            return ok(null)
        }
        if(key==='window:is-maximized') return false
        const setting = route.startsWith('settings.') && ['settings:get-notifications','research:get','sources:list','llm:get','llm:list-profiles','app:info','plugins:market'].includes(key)
        if(setting || /^(todos|calendar|timetable|notices|daily|mail|weather|library|campus-card|chat):/.test(key)){
            if(state==='loading') return new Promise(()=>{})
            if(state==='error' || (state==='partial' && /^(mail|weather|notices):/.test(key))) return fail('连接超时，请稍后重试。')
        }
        return respond(key,input)
    }
}

function save(list,input){
    const row={createdAt:updatedAt,...input,id:input.id||crypto.randomUUID(),updatedAt:new Date().toISOString()}
    const index=list.findIndex(x=>x.id===row.id)
    if(index<0) list.unshift(row)
    else list[index]=row
    return row
}
function remove(list,id){
    const index=list.findIndex(x=>x.id===id)
    if(index>=0) list.splice(index,1)
}
function respond(key,x){
    const reads={
        'mobile:dashboard':layout,'plugins:get':plugins,'plugins:get-github-proxy':'','plugins:check-updates':[],
        'plugins:market':{configured:true,entries:market,warnings:[],updatedAt},
        'account:state':account,'preferences:get-theme':theme,'preferences:get-messages':db.preferences,
        'app:info':{version:'1.0.0 · 预览',repository:'example.invalid'},
        'settings:get-general':db.general,'settings:get-notifications':db.notifications,'sources:list':sources,
        'calendar:list':events,'todos:list':todos,'timetable:cached':empty?null:db.timetable,'timetable:get':db.timetable,
        'weather:forecast':db.weather,'campus-card:balance':{balance:empty?'0.00':'126.50',updatedAt},'library:crowding':db.library,
        'notices:list':{items:notices,sources,updatedAt},'notices:unread-state':unread(),'notices:summary-queue':queue,
        'daily:view':x?{...db.daily,report:db.archive.find(item=>item.date===x)??null,progress:'',ignored:[]}:db.daily,'daily:settings':db.dailySettings,'chat:get':chat,'memory:get':memory,'chat:usage':{today:usage(empty?0:4),month:usage(empty?0:67)},
        'research:get':db.research,'llm:get':db.llm,'llm:list-profiles':{profiles,activeProfileId},
        'mail:accounts':accounts,'mail:drafts':drafts,
        'mail:overview':{configured:accounts.length>0,items:mail,errors:[],updatedAt},
        'mail:folders':{folders:accounts.filter(a=>key!=='mail:folders'||!x?.length||x.includes(a.id)).map(a=>{
            const rows=mail.filter(m=>m.accountId===a.id)
            return {accountId:a.id,path:'INBOX',name:'收件箱',specialUse:null,role:'inbox',
                messages:rows.length,unread:rows.filter(m=>!m.read).length}
        }),errors:[]}
    }
    if(Object.hasOwn(reads,key)) return ok(reads[key])
    const notice=notices.find(n=>n.url===x?.url)
    const message=mail.find(m=>m.id===x?.id)
    switch(key){
        case 'plugins:stars': return ok(28)
        case 'plugins:has-readme': return ok(true)
        case 'plugins:readme': return ok({name:'校园工具',markdown:'校园工具 · 离线体验版'})
        case 'plugins:set-enabled': {
            const plugin=installed.find(p=>p.manifest.id===x.id)
            if(plugin)plugin.enabled=x.enabled
            return ok(plugins)
        }
        case 'plugins:remove': {
            const index=installed.findIndex(p=>p.manifest.id===x.id)
            if(index>=0)installed.splice(index,1)
            return ok(plugins)
        }
        case 'calendar:sync-exams': return ok({added:0,updated:0,removed:0,total:0})
        case 'campus-card:open-records': {
            const dialog = document.createElement('dialog')
            dialog.className = 'calendar-dialog'
            dialog.innerHTML = '<h2>消费记录</h2><p>今日 · 08:15　早餐　− ¥6.50</p><p>昨日 · 17:40　晚餐　− ¥15.00</p><form method="dialog"><button class="secondary-button">关闭</button></form>'
            dialog.onclose = () => dialog.remove()
            document.body.append(dialog)
            dialog.showModal()
            return ok(null)
        }
        case 'mobile:save-dashboard': {
            const next=readDashboardLayout(x)
            if(!next)return fail('布局保存失败，尺寸或顺序无效。')
            layout=next
            return ok(null)
        }
        case 'account:logout': return ok(Object.assign(account,signedOut))
        case 'account:verify':
        case 'account:login': return ok(Object.assign(account,{username,status:'signed-in',message:'',lastLogin:updatedAt}))
        case 'preferences:set-theme': theme=x; return ok(theme)
        case 'preferences:set-messages': db.preferences=x; emit('preferences:messages-changed',x); return ok(x)
        case 'settings:set-sidebar': db.general.sidebar=x; emit('settings:sidebar-changed',x); return ok(db.general)
        case 'settings:set-close-action': db.general.closeAction=x; return ok(db.general)
        case 'settings:set-launch-at-login': db.general.launchAtLogin=x; return ok(db.general)
        case 'todos:save':
        case 'calendar:save': {
            const row=save(key.startsWith('todos')?todos:events,x)
            const item = db.daily.report?.items.find(item=>item.id===row.id)
            if(item) Object.assign(item,{title:row.title, [item.kind]:row})
            emit('agenda:changed')
            return ok(row)
        }
        case 'calendar:save-many': {
            const rows=x.map(item=>save(events,item))
            emit('agenda:changed')
            return ok(rows)
        }
        case 'todos:remove':
        case 'calendar:remove': remove(key.startsWith('todos')?todos:events,x); emit('agenda:changed'); return ok(null)
        case 'todos:sync-elearning': return ok({todos,total:todos.length,syncedAt:updatedAt})
        case 'timetable:set-start-date': db.timetable.startDate=x; return ok(db.timetable)
        case 'daily:decide':
        case 'daily:confirm': {
            const items=db.daily.report?.items || []
            const from=x.state==='pending'?db.daily.ignored:items
            const index=from.findIndex(i=>i.candidateIds.some(id=>x.ids.includes(id)))
            if(index<0)return fail('未找到待确认事项')
            const [item]=from.splice(index,1)
            if(x.draft){
                const row=save(x.kind==='todo'?todos:events,x.draft)
                items.push({...item,kind:x.kind,title:row.title,date:row.dueDate||row.startDate,time:row.dueTime||row.startTime,
                    end:row.endTime||'',candidateIds:[],[x.kind]:row})
                emit('agenda:changed')
            }else (x.state==='pending'?items:db.daily.ignored).push(item)
            emit('daily:changed')
            return ok(null)
        }
        case 'daily:configure': db.dailySettings=x; return ok(null)
        case 'daily:cancel':
        case 'daily:generate':
            db.daily.report ??= {date:db.today,generated:updatedAt,overview:'今天暂无安排。',items:[],advice:[],statuses:[],aiError:''}
            db.daily.progress=''
            emit('daily:changed')
            return ok(null)
        case 'notices:get': return notice?ok(notice):fail('未找到通知')
        case 'notices:detail': {
            const content='请同学们在本周五 17:00 前核对个人信息并完成线上确认。\n如有疑问，请联系所在院系教务办公室。'
            return ok({content,body:content.split('\n').map(text=>({type:'element',tag:'p',children:[{type:'text',text}]})),imageCount:0,requiresLogin:false,attachments:[{name:'办理说明.pdf',url:'https://example.invalid/info.pdf'}]})
        }
        case 'notices:summary': return ok({content:'周五 17:00 前完成线上确认。',model:'Campus Demo',cached:true,relevance:'related'})
        case 'notices:set-relevance': if(notice) notice.relevance=x.relevance==='none'?null:x.relevance; return ok(notice?.relevance)
        case 'notices:mark-read':
        case 'notices:mark-many-read':
            for(const ref of [x].flat()) {
                const item=notices.find(n=>n.url===ref.url)
                if(item) item.read=true
            }
            emit('notices:unread-changed',unread())
            return ok(null)
        case 'notices:enqueue-summaries':
            queue=x.map((ref,i)=>({...ref,title:notices.find(n=>n.url===ref.url)?.title,id:String(i),status:i?'queued':'generating'}))
            emit('notices:summary-queue-changed',queue)
            return ok(null)
        case 'notices:cancel-summaries':
        case 'notices:remove-summaries':
            queue=queue.filter(task=>!x.includes(task.id))
            emit('notices:summary-queue-changed',queue)
            return ok(null)
        case 'notices:clear-summary-queue': queue=[]; emit('notices:summary-queue-changed',queue); return ok(queue)
        case 'research:save': {
            const {searchApiKey,clearSearchApiKey,...settings}=x
            Object.assign(db.research,settings,{hasSearchApiKey:!clearSearchApiKey && !!(searchApiKey||db.research.hasSearchApiKey)})
            return ok(db.research)
        }
        case 'research:campus-login':
            db.research.campus={status:'configured',loggedIn:true,email:'demo@example.invalid'}
            return ok(db.research.campus)
        case 'research:campus-logout':
            db.research.campus={status:'missing',loggedIn:false,email:null}
            return ok(db.research.campus)
        case 'chat:trace':
        case 'chat:session-trace': return ok([])
        case 'mail:test-account': return ok({smtp:!!x.smtp})
        case 'mail:cancel-setup': return ok(null)
        case 'mail:save-account':
            return ok(save(accounts,{...connection(x),id:x.id||crypto.randomUUID().replaceAll('-','').slice(0,16),
                label:x.label,enabled:x.enabled,configured:true,lastVerifiedAt:updatedAt,smtp:x.smtp?connection(x.smtp):null}))
        case 'mail:set-agent-access': {
            const entry=accounts.find(a=>a.id===x.id)
            if(!entry)return fail('邮箱账号不存在')
            entry.enabled=x.enabled
            return ok(entry)
        }
        case 'mail:remove-account':
            remove(accounts,x)
            for(const list of [mail,drafts]){
                for(const row of list.filter(item=>item.accountId===x)) remove(list,row.id)
            }
            return ok(null)
        case 'mail:messages': return ok({items:mail.filter(m=>(!x.accountIds?.length||x.accountIds.includes(m.accountId))&&(!x.unreadOnly||!m.read)&&(!x.query||m.subject.includes(x.query))&&
            (!x.scope||['all','inbox'].includes(x.scope)||x.scope==='starred'&&m.starred)),errors:[],hasMore:false,nextCursor:null})
        case 'mail:message':
            if(!message)return fail('未找到邮件')
            if(x.markRead)message.read=true
            return ok({...message,body:'你好，\n\n'+message.subject+'。请查看最新安排，如有问题请在今天下午五点之前回复。\n\n谢谢！',
                html:'',truncated:false,attachments:message.hasAttachments?[{part:'1',name:'评审安排.pdf',type:'application/pdf',size:132000}]:[],
                replyTo:[],recipients:[mailAccount.address],cc:[],messageId:x.id,references:[]})
        case 'mail:set-flags': if(message)Object.assign(message,x); return ok(null)
        case 'mail:trash': remove(mail,x); return ok(null)
        case 'mail:save-draft': return ok(save(drafts,{...x,preview:x.body.slice(0,80)}))
        case 'mail:release-draft': return ok(null)
        case 'mail:send':
            remove(drafts,x.draft.id)
            return ok({status:'sent',message:'模拟发送成功，未发送真实邮件。',messageId:crypto.randomUUID()})
        case 'mail:draft': return ok(drafts.find(d=>d.id===x))
        case 'mail:delete-draft': remove(drafts,x); return ok(null)
        case 'chat:create-session': {
            const id=crypto.randomUUID()
            chat.sessions.unshift({id,title:'新对话',createdAt:updatedAt,updatedAt,sourceMode:'auto',busy:false})
            sessions.set(id,[])
            chat.sessionId=id
            chat.turns=sessions.get(id)
            return ok(chat)
        }
        case 'chat:select-session': chat.sessionId=x; chat.turns=sessions.get(x); return ok(chat)
        case 'chat:rename-session': chat.sessions.find(s=>s.id===x.id).title=x.title; return ok(chat)
        case 'chat:delete-session':
            remove(chat.sessions,x)
            sessions.delete(x)
            return chat.sessions.length?respond('chat:select-session',chat.sessions[0].id):respond('chat:create-session')
        case 'chat:send':
            chat.turns.push({id:crypto.randomUUID(),user:x.text,reply:'今天下午 14:00 在光华楼 302 有课程设计评审。',cards:[],sourceMode:x.sourceMode,startedAt:updatedAt,finishedAt:updatedAt})
            return ok(chat)
        case 'chat:clear': chat.turns.length=0; return ok(chat)
        case 'chat:cancel': chat.busy=false; chat.status=''; return ok(chat)
        case 'sources:set-enabled': sources.find(s=>s.id===x.id).enabled=x.enabled; return ok(sources)
        case 'llm:set-enabled': db.llm.enabled=x; return ok(db.llm)
        case 'llm:models': return ok(['Campus Demo','Campus Mini'])
        case 'llm:test': return ok({elapsedMs:128})
        case 'llm:activate-profile': {
            const profile=profiles.find(item=>item.id===x)
            if(!profile)return fail('找不到配置')
            activeProfileId=x
            const {baseUrl,model,responseLimitMiB,hasApiKey}=profile
            return ok(Object.assign(db.llm,{baseUrl,model,responseLimitMiB,hasApiKey}))
        }
        case 'llm:remove-profile':
            if(x===activeProfileId)return fail('不能删除当前配置')
            remove(profiles,x)
            return ok(null)
        case 'llm:save': {
            const {profileId,profileName,baseUrl,model,responseLimitMiB,apiKey,clearApiKey,...prompts}=x
            const id=profileId??crypto.randomUUID()
            const existing=profiles.find(item=>item.id===id)
            const hasApiKey=!clearApiKey && (!!apiKey || !!existing?.hasApiKey)
            const profile={id,name:profileName||'校园助手',baseUrl,model,responseLimitMiB,hasApiKey}
            if(existing) Object.assign(existing,profile)
            else profiles.push(profile)
            activeProfileId??=id
            Object.assign(db.llm,prompts)
            if(activeProfileId===id) Object.assign(db.llm,{baseUrl,model,responseLimitMiB,hasApiKey})
            return ok({...db.llm,baseUrl,model,responseLimitMiB,hasApiKey})
        }
        case 'memory:set-enabled': memory.enabled=x;return ok(memory)
        case 'memory:save': save(memory.items,x);return ok(memory)
        case 'memory:remove': remove(memory.items,x);return ok(memory)
        case 'sources:reorder': {
            const ordered=x.map(id=>sources.find(source=>source.id===id)).filter(Boolean)
            if(ordered.length===sources.length) sources.splice(0,sources.length,...ordered)
            return ok(sources)
        }
        case 'plugins:set-github-proxy': return ok(x)
        case 'app:check-update': return ok({current:'preview',hasUpdate:false})
    }
    const field={'settings:set-notice-reminder-mode':'reminderMode','settings:set-notice-auto-summary':'autoSummary',
        'settings:set-notice-refresh-interval':'refreshInterval','settings:set-calendar-default-reminder':'calendarDefaultReminder',
        'settings:set-todo-default-reminder':'todoDefaultReminder'}[key]
    if(field){db.notifications[field]=x;return ok(db.notifications)}
    return fail('离线预览未接入此操作（'+key+'）')
}
