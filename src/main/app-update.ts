import {load} from 'cheerio'
import type {Result} from '../shared/accounts'
import type {AppUpdate} from '../shared/app-info'
import {awaitWithAbort} from './abortable.ts'

export interface AppBuild {
    revision?: string
    base?: string
    modified?: boolean
    runNumber?: number
}

const repo = 'CPJiNan/FduNav-Desktop'
export const repository = `https://github.com/${repo}`
const feed = `${repository}/commits/main.atom`
const sha = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
type Request = (url: string, options: RequestInit) => Promise<Response>
type Run = { head_sha: string; run_number: number }

function workflow(platform: NodeJS.Platform) {
    if (platform === 'win32') return 'build-windows.yml'
    if (platform === 'darwin') return 'build-macos.yml'
    return null
}

export function buildsPage(platform: NodeJS.Platform) {
    const file = workflow(platform)
    return file ? `${repository}/actions/workflows/${file}?query=branch%3Amain+is%3Asuccess` : `${repository}/commits/main`
}

function officialRun(value: unknown, file: string): value is Run {
    const run = value as (Record<string, unknown> & { repository?: { full_name?: unknown } }) | null
    return run?.repository?.full_name === repo && run.path === `.github/workflows/${file}` &&
        run.head_branch === 'main' && run.event === 'push' && run.status === 'completed' &&
        run.conclusion === 'success' && sha(run.head_sha) && Number.isSafeInteger(run.run_number)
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

function compare(build: AppBuild, history: string[], latestRun?: number): AppUpdate['status'] {
    if (!sha(build.revision)) return 'unknown'
    const [latest, ...earlier] = history
    if (!build.modified && build.revision === latest) return 'current'
    if (build.base === latest || build.revision === latest) return 'custom'
    if (latestRun && build.runNumber && build.runNumber < latestRun) return 'available'
    if (!earlier.some(revision => revision === build.base || revision === build.revision)) return 'different'
    return latestRun === undefined ? 'commits' : 'available'
}

function retryAt(headers: Headers) {
    const seconds = Number(headers.get('retry-after'))
    const reset = Number(headers.get('x-ratelimit-reset')) * 1000
    if (seconds > 0) return Date.now() + seconds * 1000
    return reset > Date.now() ? reset : Date.now() + 60_000
}

export function createUpdateChecker(build: AppBuild, platform: NodeJS.Platform, request: Request, timeout = 12_000) {
    const file = workflow(platform)
    let limitedUntil = 0
    let pending: Promise<Result<AppUpdate>> | undefined

    function get(url: string, signal: AbortSignal) {
        return request(url, {signal, credentials: 'omit', redirect: 'error', cache: 'no-store'})
    }

    async function officialBuilds(signal: AbortSignal): Promise<Run[]> {
        if (!file || Date.now() < limitedUntil) return []
        const response = await get(`https://api.github.com/repos/${repo}/actions/workflows/${file}/runs` +
            '?branch=main&event=push&status=success&per_page=5&exclude_pull_requests=true', signal)
        if (!response.ok) {
            if (response.status === 403 || response.status === 429) limitedUntil = retryAt(response.headers)
            return []
        }
        const body = await response.json() as { workflow_runs?: unknown }
        const runs = body.workflow_runs
        if (!Array.isArray(runs) || !runs.every(run => officialRun(run, file))) return []
        return runs.sort((left, right) => right.run_number - left.run_number)
    }

    async function check(signal: AbortSignal): Promise<Result<AppUpdate>> {
        const runs = await officialBuilds(signal).catch(() => [])
        const limited = Date.now() < limitedUntil
        let history = runs.map(run => run.head_sha)
        if (!history.length) {
            signal.throwIfAborted()
            const response = await get(feed, signal)
            if (response.ok) history = mainHistory(await response.text())
        }
        const [latest] = history
        if (!latest) return {
            ok: false,
            error: limited ? 'GitHub 请求已达上限，请稍后重试。' : '未找到官方版本信息，请稍后重试。'
        }
        return {
            ok: true, data: {
                status: compare(build, history, runs[0]?.run_number), source: runs.length ? 'build' : 'main', limited,
                localChanges: !!build.modified || (!!build.base && build.base !== build.revision),
                current: sha(build.revision) ? build.revision : undefined, latest
            }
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
