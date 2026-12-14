import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {link, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {test} from 'node:test'
import {runnerImport} from 'vite'
import {readNativeHelper, startNativeHelper} from '../src/main/native-helper-process.ts'
import {observeNativeHelperInput, PluginNativeHelpers} from '../src/main/plugin-native-helper.ts'
import {authorizeWidgetChannel} from '../src/main/plugin-widget-authorization.ts'

const id = 'example.helper'
const manifest = {id, version: '1', permissions: ['widgets'], views: {'settings.llm': 'config.html'}}
const entry = `fdunav-plugin://${id}/config.html`

async function fixture(t) {
    const profile = await mkdtemp(join(await realpath(tmpdir()), 'fdunav 助手-'))
    const path = join(profile, '本机助手.cjs')
    await mkdir(join(profile, 'plugins'))
    await writeFile(path, 'setInterval(() => {}, 1000)')
    const store = {
        owner: {directory: 'first', manifest, enabled: true},
        nativeHelperOwner: key => key === id && store.owner,
        async setNativeHelper(owner, nativeHelper) {
            assert.equal(store.owner, owner)
            return store.owner = {...owner, nativeHelper}
        }
    }
    const frame = {url: entry, isDestroyed: () => false}
    frame.parent = {frames: [frame]}
    const webContents = Object.assign(new EventEmitter(), {
        mainFrame: frame.parent, focusedFrame: frame, isDestroyed: () => false
    })
    const window = {webContents, isVisible: () => true, isFocused: () => true, isDestroyed: () => false}
    observeNativeHelperInput(webContents)
    const dialog = {
        opened: 0,
        async showOpenDialog() {
            dialog.opened++
            return {canceled: false, filePaths: [path]}
        },
        async showMessageBox(_, options) {
            assert.equal(options.defaultId, 0)
            assert.ok(options.detail.includes(path) && /[a-f0-9]{64}/.test(options.detail))
            return {response: 1}
        }
    }
    const options = {profile, store, dialog, surface: () => null, packaged: false}
    const helpers = new PluginNativeHelpers(options)
    const status = () => helpers.invoke(window, id, 'status')
    const wake = () => helpers.invoke(window, id, 'wake')
    const click = () => {
        webContents.emit('before-mouse-event', null, {type: 'mouseDown', button: 'left'})
        webContents.emit('before-mouse-event', null, {type: 'mouseUp', button: 'left'})
        return wake()
    }
    t.after(async () => {
        helpers.stop()
        await rm(profile, {recursive: true, force: true})
    })
    return {profile, path, store, frame, webContents, window, dialog, options, helpers, status, wake, click}
}

test('widget access is owner-only with no management, arguments or locked access', () => {
    const request = (input, locked = false, channel = 'plugins:native-helper') =>
        authorizeWidgetChannel(manifest, locked, channel, input)
    const input = {pluginId: id, action: 'wake'}
    assert.equal(request(input), true)
    assert.equal(request(input, true), false)
    assert.equal(request({...input, pluginId: 'other'}), false)
    assert.equal(request({...input, path: 'arbitrary.cjs'}), false)
    assert.equal(request({...input, action: 'revoke'}), false)
    assert.equal(request(input, false, 'plugins:native-helper-revoke'), false)
    assert.equal(request(input, false, 'plugins:native-helper-list'), false)
})

test('only an active declared frame can consume a single gesture', async t => {
    const {helpers, status, wake, click, dialog, webContents, frame, window, options} = await fixture(t)
    assert.deepEqual(await status(), {ok: true, status: 'unbound'})
    assert.equal((await wake()).code, 'denied')
    webContents.emit('before-input-event', null, {type: 'keyDown', key: 'Enter'})
    assert.equal((await helpers.invoke(window, id, 'unknown')).code, 'denied')
    assert.equal((await wake()).code, 'denied')
    for (const url of ['fdunav-plugin://other/config.html', `fdunav-plugin://${id}/worker.html`, 'https://example.org/']) {
        frame.url = url
        assert.equal((await click()).code, 'denied')
    }
    frame.url = entry
    window.isFocused = () => false
    assert.equal((await click()).code, 'denied')
    window.isFocused = () => true
    options.surface = () => false
    assert.equal((await click()).code, 'denied')
    assert.equal(dialog.opened, 0)
    options.surface = () => null
    dialog.showOpenDialog = async () => ({canceled: true, filePaths: []})
    webContents.emit('before-input-event', null, {type: 'keyDown', key: 'Enter'})
    assert.equal((await wake()).code, 'cancelled')
    assert.equal((await wake()).code, 'denied')
    webContents.emit('before-input-event', null, {type: 'keyDown', key: 'Enter'})
    webContents.emit('blur')
    assert.equal((await wake()).code, 'denied')
})

test('concurrent requests and a reinstalled plugin cannot reuse a pending approval', async t => {
    const {click, store, dialog, status} = await fixture(t)
    dialog.showMessageBox = async () => {
        store.owner = {...store.owner, directory: 'second'}
        return {response: 1}
    }
    const first = click()
    assert.equal((await click()).code, 'busy')
    assert.equal((await first).code, 'denied')
    assert.equal(dialog.opened, 1)
    assert.equal((await status()).status, 'unbound')
})

test('declined consent, changed bytes during approval, startup failure and retry', async t => {
    const {path, dialog, click, status} = await fixture(t)
    dialog.showMessageBox = async () => ({response: 0})
    assert.equal((await click()).code, 'denied')
    assert.equal((await status()).status, 'unbound')
    dialog.showMessageBox = async () => {
        await writeFile(path, 'process.exit(1)')
        return {response: 1}
    }
    assert.equal((await click()).code, 'changed')
    assert.equal((await status()).status, 'unbound')
    assert.equal((await click()).code, 'failed')
    assert.equal((await status()).status, 'bound')
    assert.equal((await click()).code, 'failed')
    assert.equal(dialog.opened, 3)
})

test('successful wake tracks only one process, revoke drops the binding', async t => {
    const {click, status, helpers, dialog} = await fixture(t)
    assert.deepEqual(await click(), {ok: true, status: 'started'})
    assert.deepEqual(await click(), {ok: true, status: 'running'})
    assert.equal(dialog.opened, 1)
    await helpers.revoke(id)
    assert.equal((await status()).status, 'unbound')
})

test('reject plugin data, hard links, directory junctions and oversized files', async t => {
    const {profile, path} = await fixture(t)
    const file = join(profile, 'plugins', 'script.cjs')
    await writeFile(file, 'process.exit()')
    await assert.rejects(readNativeHelper(file, profile))
    const alias = join(profile, 'alias')
    await symlink(join(profile, 'plugins'), alias, 'junction')
    await assert.rejects(readNativeHelper(join(alias, 'script.cjs'), profile))
    await link(file, join(profile, 'link.cjs'))
    await assert.rejects(readNativeHelper(join(profile, 'link.cjs'), profile))
    await truncate(path, 16 * 1024 * 1024 + 1)
    await assert.rejects(readNativeHelper(path, profile))
})

test('run verified bytes from stdin with a constrained environment and builtin imports', async t => {
    const {profile, path} = await fixture(t)
    await writeFile(path, `
        const fs = require('node:fs'), path = require('node:path')
        let blocked = false
        try { require('./package.json') } catch (e) { blocked = e.message === 'Native helpers must be standalone' }
        fs.writeFileSync(path.join(process.env.FDUNAV_USER_DATA_DIR, 'result'), JSON.stringify({
            blocked, cwd: process.cwd(), args: process.argv.slice(1), cli: process.env.FDUNAV_CLI_TOKEN
        }))
    `)
    const {bytes} = await readNativeHelper(path, profile)
    await writeFile(path, 'process.exit(2)')
    const previous = process.env.FDUNAV_CLI_TOKEN
    process.env.FDUNAV_CLI_TOKEN = 'test-only'
    try {
        const {child, started} = startNativeHelper(bytes, profile, false)
        const [code] = await once(child, 'close')
        assert.equal(code, 0)
        assert.equal(await started, false)
        assert.deepEqual(JSON.parse(await readFile(join(profile, 'result'), 'utf8')), {
            blocked: true, cwd: dirname(process.execPath), args: ['-']
        })
    } finally {
        if (previous === undefined) delete process.env.FDUNAV_CLI_TOKEN
        else process.env.FDUNAV_CLI_TOKEN = previous
    }
})

test('catalog binds an installation privately and persists revocation on identity or consent changes', async t => {
    const {module: {PluginStore}} = await runnerImport('./src/main/plugin-store.ts', {
        environments: {inline: {resolve: {noExternal: ['electron']}}},
        plugins: [{
            name: 'unused-electron-services', enforce: 'pre',
            resolveId: id => id === 'electron' ? '\0electron' : null,
            load: id => id === '\0electron' ? 'export const safeStorage = {}, net = {}' : null
        }]
    })
    const {profile, path} = await fixture(t)
    const source = join(profile, 'source'), root = join(profile, 'plugins')
    const plugin = {apiVersion: 1, name: 'Example', ...manifest}
    await mkdir(source)
    await writeFile(join(source, 'plugin.json'), JSON.stringify(plugin))
    await writeFile(join(source, 'config.html'), '<!doctype html>')
    const store = new PluginStore(root, {async clear() {}})
    const owner = () => store.nativeHelperOwner(id)
    const bind = () => store.setNativeHelper(owner(), {path, sha256: 'a'.repeat(64)})
    await store.load()
    await store.install(source)
    await store.setEnabled(id, true)
    const first = await bind()
    await store.reload()
    assert.equal(owner().nativeHelper.path, path)
    assert.ok(!JSON.stringify(store.snapshot(false)).includes('nativeHelper'))
    await store.install(source)
    assert.notEqual(owner().directory, first.directory)
    assert.equal(owner().nativeHelper, undefined)
    await assert.rejects(store.setNativeHelper(first, first.nativeHelper))
    await bind()
    await store.setEnabled(id, false)
    await store.setEnabled(id, true)
    assert.equal(owner().nativeHelper, undefined)
    await bind()
    await store.clearNativeHelpers()
    await store.reload()
    assert.equal(owner().nativeHelper, undefined)
    await bind()
    const file = join(root, 'packages', owner().directory, 'plugin.json')
    await writeFile(file, JSON.stringify({...plugin, version: '2'}))
    await store.reload()
    assert.equal(owner().nativeHelper, undefined)
    await bind()
    await writeFile(file, JSON.stringify({...plugin, version: '2', permissions: ['widgets', 'llm']}))
    await store.reload()
    assert.equal(owner(), undefined)
    const saved = JSON.parse(await readFile(join(root, 'catalog.json'), 'utf8')).installed[0]
    assert.deepEqual(saved.manifest.permissions, ['widgets'])
    assert.equal(saved.nativeHelper, undefined)
    await store.remove(id)
    assert.equal(store.snapshot(false).installed.length, 0)
})
