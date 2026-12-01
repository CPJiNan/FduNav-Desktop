import {BrowserWindow, session} from 'electron'
import {chromium, type Browser, type BrowserContext} from 'playwright-core'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import type {CookieJar} from 'tough-cookie'
import {browserCookies} from './auth-cookies.ts'
import {validateUrl} from './fudan-auth.ts'
import {parseLessons} from './course-planner-data.ts'
import type {CourseBatch} from '../shared/course-planner'

// Runs in the official SPA. Only the two read endpoints are needed for a rehearsal.
async function readActiveBatch(username: string) {
    const {location, document} = globalThis as unknown as {location:{origin:string;pathname:string};
        document:{querySelector(selector:string): {__vue__?: any} | null}}
    if (location.origin !== 'https://xk.fudan.edu.cn' || !location.pathname.startsWith('/course-selection/')) return null
    const app = document.querySelector('#app')?.__vue__
    const getters = app?.$store?.getters
    const opts = getters?.options
    const sid = getters?.studentId, turn = opts?.turn?.id, semester = opts?.semester?.id
    if (app?.$route?.path === '/noturn') throw Error('学校当前没有开放的选课批次。')
    if (!getters?.token || ![sid,turn,semester].every(x => /^\d+$/.test(String(x))) ||
        String(app?.$route?.params?.turnId) !== String(turn) || String(app?.$route?.params?.studentId) !== String(sid)) return null
    if (opts.studentCode && String(opts.studentCode) !== username) throw Error('学校当前登录的学号与 FduNav 账号不一致。')
    const base = '/api/v1/student/course-select/'
    async function read(path: string, payload?: object) {
        const res = await fetch(base + path, {method:payload ? 'POST' : 'GET', redirect:'error',
            headers:{Authorization:getters.token,'Content-Type':'application/json'}, signal:AbortSignal.timeout(30000),
            ...(payload ? {body:JSON.stringify(payload)} : {})})
        if (!res.ok) throw Error('学校课程查询失败（HTTP ' + res.status + '）。')
        const json = await res.json() as {result: unknown; data: any}
        if (json.result) throw Error('学校暂未允许查询该选课批次。')
        return json.data
    }
    const [catalog, selected] = await Promise.all([read(`query-lesson/${sid}/${turn}`,{
        turnId:turn,studentId:Number(sid),semesterId:semester,pageNo:null,pageSize:null,canSelect:null,ids:null
    }),read(`selected-lessons/${turn}/${sid}`)])
    if (!Array.isArray(catalog?.lessons) || !Array.isArray(selected)) throw Error('无法识别本批次的课程清单。')
    const lessonIds = [...new Set([...catalog.lessons,...selected].map((item: unknown) => {
        const raw = item && typeof item === 'object' ? item as Record<string, unknown> : {}
        const lesson = raw.lesson && typeof raw.lesson === 'object' ? raw.lesson as Record<string, unknown> : raw
        return typeof lesson.id === 'number' || typeof lesson.id === 'string' ? String(lesson.id) : ''
    }).filter(Boolean))]
    let stdCounts: Record<string, unknown> = {}
    for (let offset = 0; offset < lessonIds.length; offset += 20) {
        try {
            const counts = await read(`std-count?lessonIds=${encodeURIComponent(lessonIds.slice(offset, offset + 20).join(','))}`)
            if (counts && typeof counts === 'object' && !Array.isArray(counts)) Object.assign(stdCounts, counts)
        } catch {
            // The count endpoint is optional for older or preview batches.
        }
    }
    return {id:String(semester)+'-'+turn,label:String(opts.turn.nameZh || opts.turn.name || '选课批次 '+turn),rows:catalog.lessons,selected,stdCounts}
}

type BatchData = Awaited<ReturnType<typeof readActiveBatch>>
interface BatchTab {
    url: () => string
    closed: () => boolean
    read: () => Promise<BatchData>
}

async function waitForBatch(tabs: () => BatchTab[]): Promise<CourseBatch> {
    const until = Date.now()+8*60_000
    while (Date.now()<until) {
        const opened = tabs()
        if (!opened.length) throw Error('已取消同步。')
        for (const tab of opened.reverse()) {
            const url = tab.url()
            if (!url.startsWith('https://xk.fudan.edu.cn/course-selection/')) continue
            try {
                const batch = await tab.read()
                if (batch) return {id:batch.id,label:batch.label,lessons:parseLessons(batch.rows,false,batch.stdCounts),selected:parseLessons(batch.selected,true,batch.stdCounts)}
            } catch (error) {
                // The official start button immediately reloads its named popup.
                if (tab.closed() || tab.url() !== url || (error instanceof Error && /execution context was destroyed|frame was detached/i.test(error.message))) continue
                throw error
            }
        }
        await delay(400)
    }
    throw Error('选课批次选择超时，请重新同步。')
}

export function readBrowserBatch(context: BrowserContext, username: string) {
    return waitForBatch(() => context.pages().filter(page => !page.isClosed()).map(page => ({
        url: () => page.url(), closed: () => page.isClosed(), read: () => page.evaluate(readActiveBatch,username)
    })))
}

export async function syncCourseBatch(jar: CookieJar, username: string, parent?: BrowserWindow): Promise<CourseBatch> {
    let browser: Browser | undefined
    for (const channel of ['chrome','msedge']) {
        try {
            browser = await chromium.launch({channel,headless:false,chromiumSandbox:true})
            break
        } catch { /* Try the next installed browser. */ }
    }
    if (!browser) return syncEmbedded(jar,username,parent)
    const activeBrowser = browser
    const close = () => { void activeBrowser.close().catch(()=>{}) }
    parent?.once('closed',close)
    try {
        if (parent?.isDestroyed()) throw Error('已取消同步。')
        const context = await activeBrowser.newContext({viewport:null})
        await context.addCookies(browserCookies(jar).map(c => ({
            domain:c.domain ?? new URL(c.url).hostname,path:c.path ?? '/',name:c.name!,value:c.value!,
            secure:c.secure,httpOnly:c.httpOnly,expires:c.expirationDate,
            sameSite:c.sameSite === 'no_restriction' ? 'None' : c.sameSite === 'strict' ? 'Strict' : 'Lax'
        })))
        const page = await context.newPage()
        await page.goto('https://xk.fudan.edu.cn/',{waitUntil:'commit'})
        return await readBrowserBatch(context,username)
    } finally { parent?.removeListener('closed',close); await activeBrowser.close() }
}

async function syncEmbedded(jar: CookieJar, username: string, parent?: BrowserWindow): Promise<CourseBatch> {
    const profile = session.fromPartition('course-planner-'+randomUUID(), {cache:false})
    profile.setPermissionRequestHandler((_web,_perm,reply)=>reply(false))
    for (const cookie of browserCookies(jar)) await profile.cookies.set(cookie)
    const window = new BrowserWindow({parent,width:1250,height:850,autoHideMenuBar:true,title:'复旦选课 · 选择同步批次',
        webPreferences:{session:profile,sandbox:true,contextIsolation:true,nodeIntegration:false}})
    const guard = (event: Electron.Event, url:string) => { try { validateUrl(url) } catch { event.preventDefault() } }
    const windows = new Set<BrowserWindow>()
    function track(win: BrowserWindow) {
        windows.add(win)
        win.once('closed',()=>windows.delete(win))
        win.webContents.on('will-navigate',guard)
        win.webContents.on('will-redirect',guard)
        win.webContents.setWindowOpenHandler(({url})=>{
            try { validateUrl(url) } catch { return {action:'deny'} }
            return {action:'allow',overrideBrowserWindowOptions:{autoHideMenuBar:true,
                webPreferences:{session:profile,sandbox:true,contextIsolation:true,nodeIntegration:false}}}
        })
        win.webContents.on('did-create-window',track)
    }
    track(window)
    const close = () => { for (const win of windows) if (!win.isDestroyed()) win.destroy() }
    parent?.once('closed',close)
    try {
        await window.loadURL('https://xk.fudan.edu.cn/')
        return await waitForBatch(() => [...windows].map(win => ({
            url:()=>win.webContents.getURL(),closed:()=>win.isDestroyed(),
            read:()=>win.webContents.isLoading() ? Promise.resolve(null) :
                win.webContents.executeJavaScript('('+readActiveBatch.toString()+')('+JSON.stringify(username)+')')
        })))
    } finally { parent?.removeListener('closed',close); close(); await profile.clearStorageData() }
}
