import {defineConfig} from 'electron-vite'
import react from '@vitejs/plugin-react'
import {spawnSync} from 'node:child_process'
import type {AppBuild} from './src/main/app-update'

function git(...args: string[]) {
    const result = spawnSync('git', args, {encoding: 'utf8', windowsHide: true, timeout: 5_000})
    return result.status === 0 ? result.stdout.trim() : undefined
}

function appBuild(): AppBuild {
    if (git('rev-parse', '--show-prefix') !== '') return {}
    const revision = git('rev-parse', 'HEAD')
    if (!revision) return {}
    const modified = git('--no-optional-locks', 'status', '--porcelain', '--', 'src', 'bin', 'docs/cli.md', 'resources', 'package.json',
        'package-lock.json', 'tsconfig*.json', 'electron.vite.config.ts', 'electron-builder.yml') !== ''
    const {
        GITHUB_REPOSITORY,
        GITHUB_REF,
        GITHUB_SHA,
        GITHUB_EVENT_NAME,
        GITHUB_WORKFLOW
    } = process.env
    const workflow = process.platform === 'darwin' ? 'build-macos' : 'build-windows'
    if (!modified && GITHUB_REPOSITORY === 'CPJiNan/FduNav-Desktop' && GITHUB_REF === 'refs/heads/main' &&
        GITHUB_WORKFLOW === workflow && GITHUB_EVENT_NAME === 'push' && GITHUB_SHA === revision) {
        return {revision}
    }
    for (const remote of ['upstream', 'origin']) {
        const url = git('remote', 'get-url', remote) ?? ''
        if (/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)CPJiNan\/FduNav-Desktop(?:\.git)?$/i.test(url)) {
            return {revision, base: git('merge-base', 'HEAD', `refs/remotes/${remote}/main`)}
        }
    }
    return {revision}
}

export default defineConfig({
    main: {
        define: {__FDUNAV_BUILD__: JSON.stringify(appBuild())},
        build: {rollupOptions: {input: {index: 'src/main/index.ts', 'plugin-worker': 'src/main/plugin-worker.ts'}}}
    },
    preload: {},
    renderer: {
        plugins: [react()]
    }
})
