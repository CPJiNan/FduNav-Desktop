const assert = require('node:assert/strict')
const {once} = require('node:events')
const {appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync} = require('node:fs')
const {join, resolve} = require('node:path')
const {setTimeout: delay} = require('node:timers/promises')
const {pathToFileURL} = require('node:url')
const {app, BrowserWindow, dialog, ipcMain, session} = require('electron')

const profile = process.env.FDUNAV_USER_DATA_DIR
assert.ok(profile && profile === app.commandLine.getSwitchValue('user-data-dir'), 'Run node tests/electron-plugins.mjs')
const root = resolve(profile, '..')
assert.ok(existsSync(join(root, 'guest.js')))
const helper = join(root, 'helper.cjs')
let selection, authorized = false, signedIn = false, prompts = 0, llmWrites = 0
let main
const js = code => main.webContents.executeJavaScript(code).catch(error => { throw new Error(code, {cause: error}) })
const query = selector => `document.querySelector(${JSON.stringify(selector)})`
const visible = selector => js(`${query(selector)}?.checkVisibility() === true`)

async function until(check, label) {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
        const result = await check()
        if (result) return result
        await delay(40)
    }
    throw new Error(`Timeout waiting for ${label}`)
}

async function click(selector) {
    await until(() => visible(selector + ':enabled'), selector)
    await js(`${query(selector)}.click()`)
}

async function invoke(code) {
    const result = await js(code)
    assert.ok(result?.ok, `${code} failed: ${result?.error}`)
    return result.data
}

async function reload() {
    const loaded = once(main.webContents, 'did-finish-load')
    main.webContents.reload()
    await loaded
}

async function install(name, manifest) {
    selection = join(root, name)
    if (manifest) {
        mkdirSync(selection)
        writeFileSync(join(selection, 'plugin.json'), JSON.stringify({apiVersion: 1, id: name, name, version: '1', ...manifest}))
        writeFileSync(join(selection, 'view.html'), '<!doctype html><button>Wake</button><script src="guest.js"></script>')
        copyFileSync(join(root, 'guest.js'), join(selection, 'guest.js'))
    }
    const {id} = JSON.parse(readFileSync(join(selection, 'plugin.json'), 'utf8'))
    await invoke('plugins.installFromDirectory()')
    await invoke(`plugins.setEnabled(${JSON.stringify(id)}, true)`)
    selection = undefined
}

async function guest(id, window = main, entry = 'view.html') {
    const host = pathToFileURL(resolve(__dirname, '../../out/renderer/index.html'))
    if (window !== main) host.hash = 'plugin-widget'
    assert.equal(window.webContents.getURL(), host.href)
    const src = `fdunav-plugin://${id}/${entry}`
    return until(async () => {
        if (id !== 'test.worker' && !await window.webContents.executeJavaScript(
            `${query(`iframe[src="${src}"]:not([inert])`)}?.checkVisibility()`)) return
        const frame = window.webContents.mainFrame.frames.find(item => item.url === src)
        if (frame && (entry !== 'view.html' || await frame.executeJavaScript('!!window.client'))) return code =>
            frame.executeJavaScript(code).catch(error => { throw new Error(`${id}: ${code}`, {cause: error}) })
    }, id)
}

async function setup() {
    await until(() => visible('#settings-panel-account'), 'login')
    assert.ok(await visible('#settings-tab-llm:disabled'))
    await install('test.skin', {permissions: ['accounts'], views: {app: 'view.html'}})
    await install('test.provider', {permissions: ['llm'], views: {'settings.llm': 'view.html'}})
    await install('test.widget', {
        permissions: ['widgets'], pages: [{id: 'info', title: 'Page', entry: 'view.html'}],
        widgets: [{id: 'entry', title: 'Entry', entry: 'view.html', width: 320, height: 200, transparent: false}]
    })
    await install('test.worker', {operations: {entry: 'view.html', commands: ['noop']}})
    signedIn = true
    await invoke("plugins.selectApplication('test.skin')")
    await reload()
    const theme = await guest('test.skin')
    await assert.rejects(theme("client.settings.mount('settings.llm', {x:50,y:50,width:600,height:400})"))
    await theme("client.settings.open('settings.llm')")
    await until(() => visible('#settings-panel-messages'), 'incomplete preferences')
    assert.ok(await visible('#settings-tab-llm:disabled'))
    await invoke(`messagePreferences.save({identity:'student', gender:'other', department:'数学科学学院',
        educationLevel:'undergraduate', grade:2025, major:'测试', campus:'邯郸校区'})`)
    const initial = await invoke('llm.get()')
    mock('llm:get', () => ({...initial, enabled: true, hasApiKey: true, baseUrl: 'https://example.invalid', model: 'test'}))
    mock('llm:models', () => ['test'])
    await reload()
    console.log('PASS login and preference gates')
}

async function original(provider) {
    await provider('client.settings.showOriginal()')
    await until(() => visible('#llm-api-key:enabled'), 'original LLM settings')
    assert.equal((await provider('client.nativeHelper.status()')).code, 'denied')
    for (const selector of ['.llm-clear-key', '.llm-search-panel', '[aria-label="用量"]', '#memory-enable']) {
        assert.ok(await visible(selector), selector)
    }
    await click('.plugin-return-settings')
    return guest('test.provider')
}

// Send malformed handshakes from the real parent before the host's normal iframe load handler.
async function challengeHandshake() {
    await js(`document.addEventListener('load', function challenge({target}) {
        const origin = 'fdunav-plugin://test.provider'
        if (target.src !== origin + '/view.html') return
        document.removeEventListener('load', challenge, true)
        const message = {type:'fdunav:connect', apiVersion:1, pluginId:'test.provider', surface:'settings.llm', state:{}}
        for (const change of [{apiVersion:2}, {pluginId:'test.skin'}, {surface:'app'}]) {
            target.contentWindow.postMessage({...message, ...change}, origin, [new MessageChannel().port2])
        }
        target.contentWindow.postMessage(message, origin, [new MessageChannel().port2, new MessageChannel().port2])
        window.challenged = true
    }, true)`)
}

async function settings() {
    const skin = await guest('test.skin')
    assert.ok(await skin('client.capabilities.settings'))
    assert.deepEqual(await skin('client.state.settings.map(item => [item.route, item.pluginId])'), [['settings.llm', 'test.provider']])
    await assert.rejects(skin('client.settings.showOriginal()'))
    await assert.rejects(skin("client.settings.open('page.dashboard')"))
    await assert.rejects(skin("client.call('llm.get')"))
    await skin("client.storage.set('owner', 'skin')")
    await skin("window.marker = 'untouched'")

    // An old theme can ask for the manager without understanding the new slot.
    await skin('client.window.openPluginManager()')
    await until(() => visible('#settings-panel-plugins'), 'host manager')
    await challengeHandshake()
    await click('#settings-tab-llm')
    const provider = await guest('test.provider')
    assert.equal(await js('window.challenged'), true)
    assert.equal(await provider('client.surface'), 'settings.llm')
    assert.equal(await provider("client.storage.get('owner')"), null)
    assert.equal(await provider("client.call('llm.get').then(r => r.data.model)"), 'test')
    await assert.rejects(provider("client.call('accounts.getState')"))
    await provider("client.storage.set('owner', 'provider')")
    const restored = await original(provider)
    assert.equal(await restored("client.storage.get('owner')"), 'provider')
    await restored("client.settings.open('settings.general')")
    await until(() => visible('#settings-panel-general'), 'settings provider opens another tab')
    await click('.plugin-return-app')
    await until(() => visible('iframe[title="test.skin"]'), 'restore theme')
    await skin('document.querySelector("button").focus()')
    for (const type of ['keyDown', 'keyUp']) {
        main.webContents.sendInputEvent({type, keyCode: ',', modifiers: [process.platform === 'darwin' ? 'meta' : 'control']})
    }
    await until(() => visible('#settings-panel-general'), 'settings shortcut')
    await click('.plugin-return-app')
    await until(() => js("document.activeElement === document.querySelector('.plugin-host-app iframe')"), 'theme focus')
    assert.equal(await skin('window.marker'), 'untouched')

    const region = '{x:80,y:90,width:580,height:390}'
    assert.deepEqual(await skin('client.state.pages.map(item => item.route)'), ['plugin.test.widget/info'])
    await skin(`client.pages.open(client.state.pages[0].route, ${region})`)
    const page = await guest('test.widget')
    assert.equal(await page('client.surface'), 'plugin.info')
    await skin('client.pages.close()')
    await until(async () => !await visible('.plugin-page-layer'), 'standalone page close')

    await skin(`client.settings.mount('settings.llm', ${region})`)
    const embedded = await guest('test.provider')
    assert.ok(await visible('.plugin-settings-layer iframe'))
    assert.equal(await embedded("client.storage.get('owner')"), 'provider')
    assert.equal(await skin("client.storage.get('owner')"), 'skin')
    await skin(`client.settings.setRegion({...${region}, x:120})`)
    await until(() => js("document.querySelector('.plugin-settings-layer')?.getBoundingClientRect().x === 120"), 'slot resize')
    const legacy = await original(embedded)
    await legacy('window.disconnect()')
    await until(() => visible('.plugin-settings-layer #llm-api-key:enabled'), 'closed port fallback')
    await click('.plugin-return-settings')
    await guest('test.provider')
    await skin('client.settings.close()')
    await until(async () => !await visible('.plugin-settings-layer'), 'slot close')
    await invoke("pluginWidgets.invoke('test.widget', 'open', {id:'entry'})")
    const widget = await guest('test.widget', BrowserWindow.getAllWindows().find(win => win !== main))
    await skin('client.pages.onNavigate(route => { window.route = route }).then(() => {})')
    await widget("client.navigate('page.chat')")
    await until(() => skin("window.route === 'page.chat'"), 'widget to theme')
    for (const method of ['navigate', 'settings.open']) {
        await widget(`client.${method}('settings.llm')`)
        await until(() => visible('#settings-panel-llm iframe'), 'widget to main window')
        await click('.plugin-return-app')
        await until(() => visible('iframe[title="test.skin"]'), 'restore theme')
    }
    assert.equal(await skin('window.marker'), 'untouched')
    await invoke("pluginWidgets.invoke('test.widget', 'setLocked', {id:'entry',locked:true})")
    await until(() => widget('client.state.widget.locked'), 'locked widget')
    await assert.rejects(widget("client.settings.open('settings.llm')"))
    assert.equal((await widget('client.nativeHelper.status()')).code, 'denied')
    await invoke("pluginWidgets.invoke('test.widget', 'setLocked', {id:'entry',locked:false})")
    await invoke("pluginWidgets.invoke('test.widget', 'close', {id:'entry'})")
    console.log('PASS manager, provider permissions and storage, slot, original settings, widget and theme state')
}

// Chromium dispatches trusted input to the cross-origin child. No remote debugging port is opened.
async function gesture(provider, action = 'client.nativeHelper.wake()', enter = false) {
    const cdp = main.webContents.debugger
    await provider(`window.result = null; window.action = () => ${action}; void 0`)
    if (enter) {
        for (const type of ['rawKeyDown', 'char', 'keyUp']) {
            await cdp.sendCommand('Input.dispatchKeyEvent', {
                type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
                text: type === 'char' ? '\r' : ''
            })
        }
    } else {
        const {x, y} = await js(`${query('iframe[title="test.provider"]')}.getBoundingClientRect().toJSON()`)
        const button = await provider("document.querySelector('button').getBoundingClientRect().toJSON()")
        const point = {x: x + button.x + button.width / 2, y: y + button.y + button.height / 2, button: 'left', clickCount: 1}
        await cdp.sendCommand('Input.dispatchMouseEvent', {...point, type: 'mousePressed'})
        await delay(80)
        await cdp.sendCommand('Input.dispatchMouseEvent', {...point, type: 'mouseReleased'})
    }
    const result = await until(() => provider('window.result'), enter ? 'Enter' : 'mouse click')
    assert.equal(await provider('window.trusted'), true)
    return result
}

async function nativeHelper() {
    await invoke('plugins.selectApplication(null)')
    await reload()
    await click('.rail-button[aria-label="设置"]')
    await click('#settings-tab-llm')
    const provider = await original(await guest('test.provider'))
    const worker = await guest('test.worker')
    const status = () => provider('client.nativeHelper.status().then(result => result.status)')
    main.show()
    main.moveTop()
    main.focus()
    await until(() => main.isFocused() && js("document.visibilityState === 'visible'"), 'visible, focused main window')
    assert.ok(await provider('client.capabilities.nativeHelper'))
    assert.deepEqual(await provider('client.nativeHelper.status()'), {ok: true, status: 'unbound'})
    assert.equal((await provider('client.nativeHelper.wake()')).code, 'denied')
    assert.equal((await worker('client.nativeHelper.wake()')).code, 'denied')
    main.webContents.debugger.attach()
    const invalid = await gesture(provider, 'extraArgs()')
    assert.equal(invalid.code, 'denied')
    assert.equal(prompts, 0)
    assert.equal((await gesture(provider)).code, 'cancelled')
    assert.equal((await provider('client.nativeHelper.wake()')).code, 'denied')
    selection = join(profile, 'plugins', 'rejected.cjs')
    writeFileSync(selection, 'process.exit(1)')
    assert.equal((await gesture(provider)).code, 'unsupported')

    const flag = join(profile, 'alive')
    const starts = join(profile, 'starts')
    writeFileSync(helper, `
        const fs = require('node:fs'), {join} = require('node:path')
        const profile = process.env.FDUNAV_USER_DATA_DIR
        if (profile !== ${JSON.stringify(profile)}) process.exit(1)
        fs.appendFileSync(join(profile, 'starts'), '1')
        setInterval(() => { if (!fs.existsSync(join(profile, 'alive'))) process.exit() }, 40)
        setTimeout(() => process.exit(), 15000)
    `)
    selection = helper
    assert.equal((await gesture(provider)).code, 'denied')
    assert.equal(await status(), 'unbound')
    authorized = true
    for (const enter of [false, true]) {
        writeFileSync(flag, '')
        assert.deepEqual(await gesture(provider, undefined, enter), {ok: true, status: 'started'}, enter ? 'Enter' : 'click')
        const [again, replay] = await gesture(provider, 'Promise.all([client.nativeHelper.wake(), client.nativeHelper.wake()])')
        assert.deepEqual(again, {ok: true, status: 'running'})
        assert.equal(replay.code, 'denied')
        unlinkSync(flag)
        await until(async () => await status() === 'bound', 'helper exit')
    }
    assert.equal(readFileSync(starts, 'utf8'), '11')
    assert.equal(prompts, 4)
    appendFileSync(helper, '\n// changed')
    assert.equal((await gesture(provider)).code, 'changed')
    assert.equal(await status(), 'unbound')
    writeFileSync(helper, 'process.exit(1)')
    assert.equal((await gesture(provider)).code, 'failed')
    main.webContents.debugger.detach()
    assert.equal(await status(), 'bound')
    await click('#settings-tab-plugins')
    await click('button[title="撤销唤醒授权并停止宿主启动的助手"]')
    await until(async () => !(await invoke('pluginNativeHelper.list()')).length, 'revocation')
    console.log('PASS default UI, trusted click and Enter, cancellation, consent, reuse, exit, hash mismatch, failure and revocation')
}

async function disable() {
    await invoke("plugins.setEnabled('test.provider', false)")
    assert.equal((await js("pluginNativeHelper.invoke('test.provider', 'status')")).code, 'denied')
    await invoke("plugins.selectApplication('test.skin')")
    await reload()
    const skin = await guest('test.skin')
    assert.deepEqual(await skin('client.state.settings'), [])
    await skin("client.settings.open('settings.llm')")
    await until(() => visible('#llm-api-key:enabled'), 'disabled provider fallback')
    const loaded = once(main.webContents, 'did-finish-load')
    await js('void plugins.enterSafeMode()')
    await loaded
    await until(() => visible('#settings-panel-plugins'), 'safe mode')
    assert.equal(await js("document.querySelectorAll('iframe').length"), 0)
    assert.equal((await js("pluginNativeHelper.invoke('test.skin', 'status')")).code, 'denied')
    console.log('PASS disabled provider and safe mode')
}

async function examples() {
    await invoke('plugins.exitSafeMode()')
    await install('provider')
    await install('theme')
    await invoke("plugins.selectApplication('example.settings-theme')")
    await reload()
    const theme = await guest('example.settings-theme', main, 'index.html')
    await theme("document.querySelector('#open').click()")
    await until(() => visible('#settings-panel-llm iframe'), 'example host settings')
    await click('.plugin-return-app')
    await until(() => visible('.plugin-host-app iframe'), 'return to example')
    await theme("document.querySelector('#mount').click()")
    const provider = await guest('example.settings-provider', main, 'index.html')
    await provider("document.querySelector('#status').click()")
    await until(() => provider("document.querySelector('output').textContent.includes('未绑定')"), 'example status')
    const original = await theme("document.querySelector('main').getBoundingClientRect().width")
    main.setContentSize(780, 610)
    await until(async () => {
        const width = await theme("document.querySelector('main').getBoundingClientRect().width")
        return width !== original && await js("document.querySelector('.plugin-settings-layer').getBoundingClientRect().width") === width
    }, 'ResizeObserver')
    await provider("document.querySelector('#original').click()")
    await until(() => visible('.plugin-settings-layer #llm-api-key:enabled'), 'example original')
    await theme("document.querySelector('#close').click()")
    await until(async () => !await visible('.plugin-settings-layer'), 'example close')
    console.log('PASS both SDK examples and live slot resize')
}

async function run() {
    await setup()
    await settings()
    await nativeHelper()
    await disable()
    await examples()
    assert.equal(llmWrites, 0)
    writeFileSync(join(root, 'passed'), '')
}

function mock(channel, value) {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => ({ok: true, data: value()}))
}

// Stub external services and the native dialogs only in this isolated Electron process.
global.fetch = async () => { throw new Error('Offline test') }
dialog.showOpenDialog = async (_win, options) => {
    if (options.properties.includes('openFile')) prompts++
    return {canceled: !selection, filePaths: selection ? [selection] : []}
}
dialog.showMessageBox = async (_win, options) => ({
    response: options.title === '解锁桌面组件' || (options.title === '授权本机助手' && authorized) ? 1 : 0
})
dialog.showErrorBox = (title, message) => { throw new Error(`${title}: ${message}`) }
app.once('browser-window-created', (_event, win) => {
    main = win
    win.webContents.on('console-message', event => {
        if (event.level === 'error') console.error(event.message)
    })
    session.defaultSession.webRequest.onBeforeRequest({urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']},
        (_details, reply) => reply({cancel: true}))
    mock('plugins:market', () => ({entries: []}))
    for (const channel of ['llm:save', 'llm:set-enabled']) mock(channel, () => ++llmWrites)
    mock('account:state', () => ({
        username: signedIn ? 'fixture' : null, status: signedIn ? 'signed-in' : 'signed-out', lastLogin: null, message: ''
    }))
    main.webContents.once('did-finish-load', () => run().then(() => app.quit(), error => {
        console.error(error)
        app.exit(1)
    }))
})
require('../../out/main/index.js')
