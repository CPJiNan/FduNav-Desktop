import type {BrowserWindow} from 'electron'
import type {AccessPermission, IdentityProvider, ServiceRequest} from '../shared/plugin-access'
import type {PluginManifest} from '../shared/plugins'
import type {AccountService} from './accounts'
import type {AppDatabase} from './database'
import {checkedTarget} from './plugin-hosts'
import {elearningService} from './plugin-elearning'

type SessionRead = <T>(url: string, parse: (text: string, link?: string) => T) => Promise<T>

export interface ServiceContext {
    accounts: AccountService
    db: AppDatabase
    username: string
    parent: BrowserWindow
    signal: AbortSignal
    check: () => void

    query<T>(work: (read: SessionRead) => Promise<T>): Promise<T>
}

type Handler = (context: ServiceContext, params: Record<string, string>) => Promise<unknown>
export type Operation = {
    kind: keyof typeof policies
    timeoutMs?: number
    permissions?: PluginManifest['permissions']
    run: Handler
}

export interface ServiceAdapter {
    origin: string
    identity: IdentityProvider
    operations: ReadonlyMap<string, Operation>
}

const services = new Map<string, ServiceAdapter>([['elearning', elearningService]])
const policies = {
    read: {action: 'net.request', access: ['service-read']},
    write: {action: 'net.request', access: ['service-write']},
    upload: {action: 'transfer.upload', access: ['service-write', 'file-upload']},
    download: {action: 'transfer.download', access: ['file-download']},
    open: {action: 'browser.openResource', access: ['resource-open']}
} as const

function sessionContext(base: Omit<ServiceContext, 'query'>, timeoutMs?: number): ServiceContext {
    const signal = timeoutMs ? AbortSignal.any([base.signal, AbortSignal.timeout(timeoutMs)]) : base.signal

    function check() {
        signal.throwIfAborted()
        base.check()
    }

    return {
        ...base, check, signal,
        query: work => base.accounts.withServiceSession(read => work(async (url, parse) => {
            check()
            const result = await read(url, parse)
            check()
            return result
        }), base.parent, false)
    }
}

function parseRequest(input: unknown): ServiceRequest {
    const request = input as Partial<Omit<ServiceRequest, 'params'>> & { params?: unknown } | null
    if (typeof request?.requestId !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(request.requestId) ||
        typeof request.service !== 'string' || typeof request.operation !== 'string') throw new Error('服务请求无效')
    const params = request.params === undefined ? {} : request.params
    if (!params || typeof params !== 'object' || Array.isArray(params) ||
        Object.values(params).some(value => typeof value !== 'string')) throw new Error('服务参数无效')
    return {
        requestId: request.requestId,
        service: request.service,
        operation: request.operation,
        params: params as Record<string, string>
    }
}

export function resolveService(action: string, input: unknown, manifest: PluginManifest) {
    if (!Object.values(policies).some(policy => policy.action === action)) return
    const {service, operation, requestId, params} = parseRequest(input)
    const adapter = services.get(service)
    const route = adapter?.operations.get(operation)
    if (!adapter || !route) throw new Error('服务或操作未注册')
    const policy = policies[route.kind]
    if (policy.action !== action) throw new Error('操作与访问方式不匹配')
    checkedTarget(adapter.origin, manifest.hostPermissions ?? [])
    const required: AccessPermission[] = ['net', adapter.identity, ...policy.access]
    if (required.some(key => !manifest.accessPermissions?.includes(key)) ||
        route.permissions?.some(key => !manifest.permissions.includes(key))) throw new Error('插件缺少所需权限')
    return {
        requestId,
        async run(base: Omit<ServiceContext, 'query'>) {
            const context = sessionContext(base, route.timeoutMs)
            context.check()
            const result = await route.run(context, params ?? {})
            context.check()
            return result
        }
    }
}
