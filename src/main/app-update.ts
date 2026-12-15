import {load} from 'cheerio'
import type {Result} from '../shared/accounts'
import type {AppUpdate} from '../shared/app-info'
import {awaitWithAbort} from './abortable.ts'

export interface AppBuild {
    revision?: string
    base?: string
}

const repo = 'CPJiNan/FduNav-Desktop'
export const repository = `https://github.com/${repo}`
const feed = `${repository}/commits/main.atom`
const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
type Request = (url: string, options: RequestInit) => Promise<Response>

function workflow(platform: NodeJS.Platform) {
    if (platform === 'win32') return 'build-windows.yml'
    if (platform === 'darwin') return 'build-macos.yml'
    return null
}

export function buildsPage(platform: NodeJS.Platform) {
    const file = workflow(platform)
    return file ? `${repository}/actions/workflows/${file}?query=branch%3Amain+is%3Asuccess` : `${repository}/commits/main`
}

function mainHistory(xml: string): string[] {
    const $ = load(xml, {xml: true})
    if ($('feed > id').text() !== `tag:github.com,2008:/${repo}/commits/main` ||
        $('feed > link[rel="self"]').attr('href') !== feed) return []
    const entries = $('feed > entry').toArray().map(element => {
        const entry = $(element)
        const revision = /^tag:github\.com,2008:Grit::Commit\/([a-f0-9]{40})$/.exec(entry.children('id').text())?.[1]
        return entry.children('link[rel="alternate"]').attr('href') === `${repository}/commit/${revision}` ? revision : undefined
    })
    return entries[0] ? entries.filter(sha) : []
}

export function createUpdateChecker(build: AppBuild, request: Request, timeout = 12_000) {
    let pending: Promise<Result<AppUpdate>> | undefined

    function get(url: string, signal: AbortSignal) {
        return request(url, {signal, credentials: 'omit', redirect: 'error', cache: 'no-store'})
    }

    async function check(signal: AbortSignal): Promise<Result<AppUpdate>> {
        const response = await get(feed, signal)
        if (!response.ok) return {ok: false, error: '无法获取官方版本信息。'}
        const [latest] = mainHistory(await response.text())
        if (!latest) return {ok: false, error: '未找到官方版本信息，请稍后重试。'}
        const current = sha(build.revision) ? build.revision : undefined
        return {
            ok: true,
            data: {current, hasUpdate: current !== undefined && current !== latest && build.base !== latest}
        }
    }

    return () => {
        if (pending) return pending
        const signal = AbortSignal.timeout(timeout)
        pending = awaitWithAbort(check(signal), signal).catch((): Result<AppUpdate> => ({
            ok: false,
            error: signal.aborted ? '检查更新超时，请重试。' : '无法连接 GitHub，请检查网络后重试。'
        })).finally(() => {
            pending = undefined
        })
        return pending
    }
}
