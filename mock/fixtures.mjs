import {defaultAdditionalLlmPrompts} from '../src/shared/llm-prompts.ts'
import {defaultSources} from '../src/shared/sources.ts'
import {defaultSidebarItems} from '../src/shared/general-settings.ts'
import {defaultResearchSettings, emptyCampusState} from '../src/shared/research.ts'
import {defaultDailySettings} from '../src/shared/daily-report.ts'
import {emptyMessagePreferences} from '../src/shared/message-preferences.ts'

export function fixtures(state) {
    const empty = state === 'empty', busy = state === 'busy', long = state === 'long'
    const now = new Date(), updatedAt = now.toISOString()
    const date = offset => {
        const d = new Date(now)
        d.setDate(d.getDate() + offset)
        return [d.getFullYear(), d.getMonth()+1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-')
    }
    const today = date(0), weekday = now.getDay() || 7
    const rows = (labels, make) => Array.from({length: empty ? 0 : long ? 30 : labels.length}, (_, i) =>
        make(labels[i % labels.length] + (long ? ' · 关于跨院系联合培养计划与新学期课程安排调整的补充说明（第'+(i+1)+'期）' : ''), i))
    const username = 'demo2025', address = 'demo@example.invalid'
    const account = {username, lastLogin: updatedAt, status: 'signed-in', message: ''}
    const preferences = state === 'setup' ? emptyMessagePreferences() : {identity:'student', gender:'female',
        educationLevel:'undergraduate', department:'数学科学学院', grade:now.getFullYear()-1, major:'数学与应用数学', campus:'邯郸校区'}
    const todos = rows(['提交概率论第三次作业','预约小组讨论室','归还《设计心理学》','整理访谈记录'], (title,i) =>
        ({id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),title,notes:'完成后在小组文档中更新进度。',dueDate:date([0,1,-1,0][i%4]),dueTime:i%2?'18:30':'23:59',
            completed:i%4===3,reminderMinutes:15,createdAt:updatedAt,updatedAt}))
    const events = rows(['课程设计小组评审','羽毛球训练','读书会','社团开放日'], (title,i) => ({
        id:'10000000-0000-4000-8000-'+String(i).padStart(12,'0'),title,startDate:date(i>>1),endDate:date(i>>1),allDay:i===3,startTime:i%2?'18:00':'14:00',
        endTime:i%2?'19:30':'15:30',location:i%2?'正大体育馆':'光华楼 302',notes:'提前十分钟集合',reminderMinutes:15}))
    if (state === 'done') todos.forEach(todo => { todo.completed = true })
    const startDate = date(-now.getDay()-35)
    const timetable = {kind:'undergraduate',semesters:[{id:'1',name:'本学期',startDate}],semesterId:'1',startDate,updatedAt,
        courses:rows(['概率论与数理统计','交互设计基础'],(name,i)=>({id:'c'+i,name,teachers:['陈老师'],room:'第三教学楼 3102',
            weekday:(weekday+i-1)%7+1,startUnit:1,endUnit:2,weeks:Array.from({length:16},(_,j)=>j+1)}))}
    if (state === 'packed') {
        Object.assign(events[3], {startDate:today,endDate:today})
        Object.assign(timetable.courses[1],{weekday,startUnit:3,endUnit:4})
        events.push({...events[0],id:'10000000-0000-4000-8000-000000000004',
            title:'跨院系联合创新实践课程期末项目展示与评审答疑',startTime:'15:00',endTime:'16:30',location:'江湾校区 · 第二教学楼 201'})
        events.push({...events[0],id:'10000000-0000-4000-8000-000000000005',
            title:'读书小组线上分享',startTime:'20:30',endTime:'21:15',location:'线上会议'})
    }
    if (['upcoming', 'ongoing', 'tomorrow'].includes(state)) {
        const start = new Date(now)
        if (state === 'tomorrow') {
            start.setDate(now.getDate()+1)
            start.setHours(9,0)
        } else start.setMinutes(start.getMinutes() + (state === 'upcoming' ? 22 : -10))
        const end = new Date(+start + 90 * 60000)
        const clock = time => [time.getHours(),time.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':')
        const local = time => [time.getFullYear(), time.getMonth()+1, time.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
        const event = {...events[0],startTime:clock(start),endTime:clock(end),startDate:local(start),endDate:local(end)}
        events.splice(0,events.length,event)
        timetable.courses=[]
    }
    const sources = defaultSources.slice(0,6).map((s,i)=>({...s,enabled:i!==1,revision:1,listUrl:s.url,updatedAt,lastError:null}))
    const notices = rows(['本学期选课调整与补退选安排','校园夜间出入管理提醒','邯郸校区部分食堂营业时间调整','奖学金发放进度说明'],(title,i)=>{
        const source=sources[[0,2,3,4][i%4]]
        return {title,url:'https://example.invalid/'+i,sourceName:source.name,sourceId:source.id,read:i%3===2,
            published:date(-i),relevance:['related','maybe',null][i%3]}
    })
    const mailAccount = {id:'campus_demo_0001',label:'校园邮箱',address,username:address,host:'imap.example.invalid',port:993,
        security:'tls',enabled:true,configured:true,lastVerifiedAt:updatedAt,smtp:{address,username:address,host:'smtp.example.invalid',port:465,security:'tls'}}
    const mail = rows(['小组评审时间已确认','馆藏图书到期提醒','本周实验室例会纪要'],(subject,i)=>({
        id:'m'+i,subject,accountId:mailAccount.id,accountAddress:address,folder:'INBOX',from:['许同学','图书馆','实验室'][i%3],
        fromAddress:'team@example.invalid',to:address,receivedAt:new Date(+now-i*3600000).toISOString(),read:i%3===1,starred:i%3===0,hasAttachments:i%3===0}))
    const chat = {username,sessionId:'s1',sessions:[{id:'s1',title:'今天的安排',createdAt:updatedAt,updatedAt,sourceMode:'auto',busy}],
        turns:rows(['我今天有什么安排？','下午在哪里集合？'],(user,i)=>({id:'turn'+i,user,
            reply:i%2?'在光华楼 302，建议提前十分钟到达。':'上午有概率论，下午两点小组评审，晚上六点羽毛球训练。',
            sourceMode:'auto',cards:i===0?[{kind:'event',event:events[0]}]:[],startedAt:updatedAt,finishedAt:updatedAt})),busy,status:busy?'正在整理日程…':'',
        sources:[],research:{webReady:true,campus:emptyCampusState()}}
    const report = {date:today,generated:updatedAt,overview:events.length===1?'课程设计评审前请准备好展示材料。':'今天有两场活动。下午评审前记得打印材料，晚上有羽毛球训练。',
        items:events.slice(0,2).map(event=>({id:event.id,kind:'event',title:event.title,date:event.startDate,time:event.startTime,end:event.endTime,
            place:event.location,citations:[{label:'日历'}],candidateIds:[],event})),advice:[],statuses:[],aiError:''}
    for(const todo of todos){
        report.items.push({id:todo.id,kind:'todo',title:todo.title,date:todo.dueDate,time:todo.dueTime,end:'',place:'',
            citations:[{label:'待办'}],candidateIds:[],todo})
    }
    if(!empty)report.items.push({id:'pending',kind:'todo',title:'完成补退选信息确认',date:today,time:'17:00',end:'',place:'',
        citations:[{label:'教务处',notice:notices[0]}],candidateIds:['pending']})
    const archive = empty ? [] : ['读书会分享','实验室例会','校园摄影实践'].map((title,index)=>{
        const day = date(-index-1)
        const event = {...events[0],title,startDate:day,endDate:day,startTime:'14:00',endTime:'15:30'}
        return {...report,date:day,generated:day+'T08:00:00',overview:'今天下午有一项安排：'+title+'。',items:[
            {id:event.id,kind:'event',title,date:day,time:event.startTime,end:event.endTime,
                place:event.location,citations:[{label:'日历'}],candidateIds:[],event}
        ]}
    })
    const outlook = [
        ['晴','小雨','大雨','阴','小雪'],
        ['多云','阴','小雨','雷阵雨','雾'],
        ['小雨','大雨','多云','阴','晴'],
        ['小雪','大雪','阴','多云','晴']
    ]
    const campuses = ['邯郸','江湾','张江','枫林'].map((name,i)=>({
        id:['handan','jiangwan','zhangjiang','fenglin'][i],name:name+'校区',
        days:outlook[i].map((condition,j)=>{
            const snow=condition.includes('雪'), rain=condition.includes('雨')
            const low=snow?-3:rain?6:9+i-j
            return {period:date(j),condition,low,high:low+(snow?5:rain?4:9),humidity:rain?'91%':'68%',
                windDirection:rain?'东北风':'东南风',windLevel:condition==='大雨'?'5级':'3级',
                description:'',warnings:condition==='大雨'?['大雨，出门记得带伞']:[]}
        })
    }))
    return {account,preferences,events,todos,mail,mailAccount,notices,sources,chat,timetable,updatedAt,today,
        archive,daily:{report:empty?null:report,dates:archive.map(item=>item.date),ignored:[],progress:busy?'正在整理校园消息…':''},
        dailySettings:{...defaultDailySettings},research:defaultResearchSettings(),
        weather:{campuses:empty?[]:campuses,updatedAt},library:{items:empty?[]:['文科馆','理科馆','江湾馆'].map((name,i)=>({id:String(i),name,count:[532,289,78][i]})),updatedAt},
        general:{launchAtLogin:false,launchAtLoginAvailable:false,closeAction:'quit',sidebar:defaultSidebarItems},
        notifications:{calendarDefaultReminder:15,todoDefaultReminder:15,reminderMode:'related',refreshInterval:30,autoSummary:true},
        llm:{...defaultAdditionalLlmPrompts(),baseUrl:'https://example.invalid/v1',model:'Campus Demo',responseLimitMiB:64,hasApiKey:!empty,enabled:!empty,summaryPrompt:'提取校园通知中的时间、地点和关键事项。'}}
}
