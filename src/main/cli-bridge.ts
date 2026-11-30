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

export async function answerCli(endpoint: CliEndpoint,
                                execute: (command: string, input: unknown) => Promise<Result<unknown>>,
                                delivered: (command: string) => void) {
    const url = `http://127.0.0.1:${endpoint.port}`
    const headers = {Authorization: `Bearer ${endpoint.token}`}
    try {
        const request = await fetch(`${url}/request`, {
            method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(5_000)
        })
        if (!request.ok) return
        const {command, input} = await request.json() as {command?: unknown; input?: unknown}
        let result: Result<unknown>
        try {
            result = typeof command === 'string' ? await execute(command, input) : {ok: false, error: '命令无效。'}
        } catch {
            result = {ok: false, error: 'FduNav 服务初始化失败。'}
        }
        const response = await fetch(`${url}/result`, {
            method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(30_000),
            body: JSON.stringify(result.ok ? {...result, data: result.data ?? null} : result)
        })
        await response.body?.cancel()
        if (response.ok && result.ok && typeof command === 'string') delivered(command)
    } catch {
        // The CLI may have exited while a business operation was still running.
    }
}
