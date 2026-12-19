import {net} from 'electron'
import {mkdtemp, open, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {PluginDownloadProgress} from '../shared/plugins'

export const pluginArchiveByteLimit = 256 * 1024 * 1024
export const pluginDownloadIdleTimeoutMs = 30_000
export const pluginDownloadAttempts = 3

const retryDelays = [1_000, 2_000]
const progressIntervalMs = 120

export interface PluginDownloadOptions {
    url: string
    source: PluginDownloadProgress['source']
    signal?: AbortSignal
    onProgress?: (progress: PluginDownloadProgress) => void
    validateFinalUrl?: (url: URL) => void
}

export interface DownloadedPluginArchive {
    file: string
    directory: string
}

class DownloadError extends Error {
    constructor(message: string, readonly retryable: boolean) {
        super(message)
        this.name = 'DownloadError'
    }
}

const cancelError = () => new Error('安装已取消。')

function delay(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(cancelError())
            return
        }
        let timer: ReturnType<typeof setTimeout>
        const abort = () => {
            clearTimeout(timer)
            reject(cancelError())
        }
        timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort)
            resolve()
        }, ms)
        signal?.addEventListener('abort', abort, {once: true})
    })
}

function report(onProgress: PluginDownloadOptions['onProgress'], progress: PluginDownloadProgress) {
    try {
        onProgress?.(progress)
    } catch {
    }
}

async function downloadOnce(options: PluginDownloadOptions, attempt: number): Promise<DownloadedPluginArchive> {
    const idle = new AbortController()
    const signal = options.signal ? AbortSignal.any([options.signal, idle.signal]) : idle.signal
    let timer: ReturnType<typeof setTimeout> | undefined
    let response: Response | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    let directory = ''
    let received = 0
    let total: number | null = null
    let lastProgress = 0

    const resetIdle = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
            idle.abort(new DOMException('下载空闲超时。', 'TimeoutError'))
        }, pluginDownloadIdleTimeoutMs)
    }
    const emit = (force = false, status: PluginDownloadProgress['status'] = 'downloading') => {
        const now = Date.now()
        if (!force && now - lastProgress < progressIntervalMs) return
        lastProgress = now
        report(options.onProgress, {
            source: options.source,
            status,
            received,
            total,
            attempt,
            attempts: pluginDownloadAttempts
        })
    }

    try {
        resetIdle()
        emit(true)
        response = await net.fetch(options.url, {redirect: 'follow', signal})
        resetIdle()
        if (!response.ok) {
            throw new DownloadError(`下载插件失败（HTTP ${response.status}）。`,
                response.status === 408 || response.status === 429 || response.status >= 500)
        }
        if (response.url && options.validateFinalUrl) {
            try {
                options.validateFinalUrl(new URL(response.url))
            } catch (error) {
                throw new DownloadError(error instanceof Error ? error.message : '插件下载地址无效。', false)
            }
        }
        const length = response.headers.get('content-length')
        const encoding = response.headers.get('content-encoding')?.trim().toLowerCase()
        const bytes = length !== null && /^\d+$/.test(length) ? Number(length) : NaN
        total = (!encoding || encoding === 'identity') && Number.isSafeInteger(bytes) ? bytes : null
        if (total !== null && total > pluginArchiveByteLimit) {
            throw new DownloadError('插件压缩包不能超过 256 MiB。', false)
        }
        if (!response.body) throw new DownloadError('下载插件失败。', true)

        directory = await mkdtemp(join(tmpdir(), 'fdunav-plugin-'))
        const file = join(directory, 'plugin.zip')
        const handle = await open(file, 'wx', 0o600)
        try {
            emit(true)
            reader = response.body.getReader()
            for (; ;) {
                const {done, value} = await reader.read()
                if (done) break
                resetIdle()
                received += value.byteLength
                if (received > pluginArchiveByteLimit) throw new DownloadError('插件压缩包不能超过 256 MiB。', false)
                await handle.writeFile(value)
                resetIdle()
                emit()
            }
        } finally {
            await handle.close()
        }
        if (total !== null && total !== received) throw new DownloadError('插件下载内容不完整。', true)
        emit(true, 'installing')
        return {file, directory}
    } catch (error) {
        if (directory) await rm(directory, {recursive: true, force: true}).catch(() => undefined)
        if (options.signal?.aborted) throw cancelError()
        if (idle.signal.aborted) {
            throw new DownloadError(`下载超时：${pluginDownloadIdleTimeoutMs / 1000} 秒内没有收到数据。`, true)
        }
        throw error
    } finally {
        if (timer) clearTimeout(timer)
        if (reader) {
            await reader.cancel().catch(() => undefined)
            reader.releaseLock()
        } else {
            await response?.body?.cancel().catch(() => undefined)
        }
    }
}

export async function downloadPluginArchive(options: PluginDownloadOptions): Promise<DownloadedPluginArchive> {
    for (let attempt = 1; attempt <= pluginDownloadAttempts; attempt++) {
        if (options.signal?.aborted) throw cancelError()
        try {
            return await downloadOnce(options, attempt)
        } catch (error) {
            if (options.signal?.aborted) throw cancelError()
            const retryable = error instanceof DownloadError ? error.retryable : true
            if (!retryable || attempt >= pluginDownloadAttempts) {
                if (attempt > 1 && error instanceof Error) {
                    throw new Error(`${error.message}（已尝试 ${attempt} 次）`)
                }
                throw error
            }
            report(options.onProgress, {
                source: options.source,
                received: 0,
                total: null,
                attempt: attempt + 1,
                attempts: pluginDownloadAttempts
            })
            await delay(retryDelays[attempt - 1] ?? retryDelays[retryDelays.length - 1], options.signal)
        }
    }
    throw new Error('下载插件失败。')
}
