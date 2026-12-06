import {type IncomingMessage, request} from 'node:http'
import type {Result} from '../shared/accounts'

interface CliEndpoint {
    port: number
    token: string
}

export function cliEndpoint(value: unknown): CliEndpoint | undefined {
    const endpoint = value as Partial<CliEndpoint> | null
    if (!endpoint || typeof endpoint.port !== 'number' || !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535 ||
        typeof endpoint.token !== 'string' || !/^[a-f0-9]{64}$/.test(endpoint.token)) return
    return {port: endpoint.port, token: endpoint.token}
}

function post(endpoint: CliEndpoint, path: '/request' | '/result', timeout: number, body?: string) {
    return new Promise<IncomingMessage>((resolve, reject) => {
        const outgoing = request({
            hostname: '127.0.0.1',
            port: endpoint.port,
            path,
            method: 'POST',
            agent: false,
            signal: AbortSignal.timeout(timeout),
            headers: {
                Authorization: `Bearer ${endpoint.token}`,
                ...(body !== undefined && {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(body)
                })
            }
        }, resolve)
        outgoing.once('error', reject)
        outgoing.end(body)
    })
}

async function readCommand(response: IncomingMessage) {
    // Allow the CLI's 64 MiB input plus the JSON command envelope.
    const limit = 64 * 1024 * 1024 + 256
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > limit) throw new Error('CLI 请求超出大小上限。')
        chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as { command?: unknown; input?: unknown }
}

export async function answerCli(endpoint: CliEndpoint,
                                execute: (command: string, input: unknown) => Promise<Result<unknown>>,
                                delivered: (command: string) => void) {
    try {
        const incoming = await post(endpoint, '/request', 5_000)
        if (incoming.statusCode !== 200) {
            incoming.destroy()
            return
        }
        const input = await readCommand(incoming).catch(() => null)
        const command = input?.command
        let result: Result<unknown>
        try {
            result = typeof command === 'string' ? await execute(command, input?.input) : {
                ok: false,
                error: 'CLI 请求格式无效或不完整。'
            }
        } catch {
            result = {ok: false, error: 'FduNav 服务初始化失败。'}
        }
        const body = JSON.stringify(result.ok ? {...result, data: result.data ?? null} : result)
        const response = await post(endpoint, '/result', 30_000, body)
        response.destroy()
        if (response.statusCode === 204 && result.ok && typeof command === 'string') delivered(command)
    } catch {
        // The CLI may have exited while a business operation was still running.
    }
}
