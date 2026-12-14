// Run on a desktop with npm run build && node tests/electron-plugins.mjs.
import {spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import electron from 'electron'
import {build} from 'vite'
import {buildExamples} from '../examples/plugin-settings/build.mjs'

// Keep the profile alive until Electron and its utility processes have closed their files.
const root = mkdtempSync(join(realpathSync(tmpdir()), 'fdunav-plugins-'))
try {
    await buildExamples(root)
    await build({
        configFile: false, publicDir: false, logLevel: 'error',
        build: {
            lib: {entry: join(import.meta.dirname, 'fixtures/guest.js'), formats: ['iife'], name: 'Guest', fileName: () => 'guest.js'},
            outDir: root, emptyOutDir: false
        }
    })
    const profile = join(root, 'profile')
    mkdirSync(profile)
    const env = {...process.env, FDUNAV_USER_DATA_DIR: profile}
    delete env.FDUNAV_CLI_PORT
    delete env.FDUNAV_CLI_TOKEN
    delete env.ELECTRON_RENDERER_URL
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(electron, [join(import.meta.dirname, 'fixtures/host.cjs'), `--user-data-dir=${profile}`],
        {env, stdio: 'inherit', timeout: 120_000})
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
    if (!process.exitCode && !existsSync(join(root, 'passed'))) throw new Error('Electron exited before tests finished')
} finally {
    rmSync(root, {recursive: true, force: true, maxRetries: 5})
}
