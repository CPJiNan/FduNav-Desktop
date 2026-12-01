// Bundle with rolldown (platform node, external electron), then run with Electron.
import {app, BrowserWindow} from 'electron'
import {join} from 'node:path'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {createBusinessHandlers} from '../src/main/business-handlers'
import {registerResearchHandlers} from '../src/main/research'
import {registerTimetableHandlers} from '../src/main/timetable'
import {setPluginAssetResolver} from '../src/main/plugin-assets'
import type {AccountService} from '../src/main/accounts'
import type {AppDatabase} from '../src/main/database'

app.setAppPath(process.cwd())
app.setPath('userData', mkdtempSync(join(tmpdir(), 'fdunav-sync-')))
app.whenReady().then(async () => {
    setPluginAssetResolver(async (_id,path) => join(process.cwd(),'plugins/treehole/resources',path))
    const win = new BrowserWindow({show: false, webPreferences: {
        preload: join(process.cwd(), 'out/preload/index.js'), contextIsolation: true, sandbox: true
    }})
    const business = createBusinessHandlers(event => event.sender === win.webContents, () => win)
    const batch = {id:'fixture',label:'Fixture',lessons:[],selected:[]}
    const accounts = {getState: () => ({status:'signed-in',username:'fixture'}),courseBatch:async () => batch} as unknown as AccountService
    const db = {} as AppDatabase
    registerResearchHandlers(db,accounts,business.register)
    registerTimetableHandlers(db,accounts,business.register)
    await win.loadURL('data:text/html,<title>IPC regression</title>')
    const result = await win.webContents.executeJavaScript(`(async () => {
        const {research,timetable} = window.fdunavServices
        const score = await research.scorePosts([{id:1,body:'面试和实习简历',tags:[]}],['求职'])
        const batch = await timetable.courseBatch()
        const invalid = await research.floors(-1,0)
        return {score,batch,invalid}
    })()`)
    assert(result.score.ok)
    assert.equal(result.score.data.bodyRuns,1)
    assert.deepEqual(result.batch,{ok:true,data:batch})
    assert.equal(result.invalid.ok,false)
    const cli = await business.call('commands',undefined)
    assert(cli.ok)
    if (cli.ok) {
        const commands = cli.data as string[]
        assert(commands.includes('treehole score'))
        assert(commands.includes('timetable course-batch'))
    }
    const scored = await business.call('treehole:score',{posts:[{id:1,body:'面试和实习简历',tags:[]}],interests:['求职']})
    assert(scored.ok)
    if (scored.ok) assert.equal((scored.data as {bodyRuns:number}).bodyRuns,0)
    console.log('Real preload IPC, shared business registry, CLI command listing, cached treehole scoring and course sync passed.')
    app.exit(0)
}).catch(error => {console.error(error);app.exit(1)})
