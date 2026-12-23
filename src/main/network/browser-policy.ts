import type {BrowserOptions} from '../../shared/plugin-access'
import {checkedTarget, isFudanHost} from '../plugin-hosts.ts'
import {identityOrigins, originPolicy, type ResourceRule, resourceRules} from './trusted-origins.ts'

export function browserPolicy(options: BrowserOptions, hosts: string[]) {
    const {allowedOrigins} = options
    const auth: unknown = options.auth
    if (auth !== undefined && auth !== 'fudan-uis') throw new Error('身份源无效')
    if (!Array.isArray(allowedOrigins) || !allowedOrigins.length || allowedOrigins.length > 32) throw new Error('窗口域名无效')
    const initial = checkedTarget(options.url, hosts)
    const captureOrigins = new Set<string>()
    const resources = new Map<string, ResourceRule>()
    for (const origin of allowedOrigins) {
        const url = checkedTarget(origin, hosts)
        if (url.origin !== origin) throw new Error('交互站点尚未获宿主批准')
        if (!auth || isFudanHost(url.hostname)) {
            captureOrigins.add(origin)
            continue
        }
        const rule = resourceRules.find(item => item.page === initial.origin && item.origin === origin)
        if (!rule) throw new Error('交互站点尚未获宿主批准')
        resources.set(origin, rule)
    }
    if (!captureOrigins.has(initial.origin)) throw new Error('起始地址未获准')
    const origins = new Set(captureOrigins)
    if (auth) for (const origin of identityOrigins) origins.add(origin)
    const targets = new Map([...origins].map(origin => [origin, originPolicy(origin)]))
    for (const [origin, rule] of resources) targets.set(origin, rule.policy)
    return {initial, origins, captureOrigins, targets, resources}
}

export function allowsResource(resources: ReadonlyMap<string, ResourceRule>, page: string,
                               request: { url: string; method: string; resourceType: string }) {
    if (!resources.size || request.method !== 'GET') return false
    const target = new URL(request.url)
    const rule = resources.get(target.origin)
    return !!rule && !target.username && !target.password && page.startsWith(rule.page + '/') &&
        rule.types.has(request.resourceType)
}
