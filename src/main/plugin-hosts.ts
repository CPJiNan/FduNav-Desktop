import {validHostLabel} from '../shared/hostname.ts'
import {isIP} from 'node:net'

const wildcards = new Map([
    ['https://*.fudan.edu.cn', isFudanHost],
    ['https://*.fduhole.com', isFduholeHost]
])

function validHostname(hostname: string) {
    const labels = hostname.split('.')
    const tld = labels.pop()
    return !!tld && /^[a-z]{2,63}$/.test(tld) && labels.length > 0 &&
        labels.every(validHostLabel)
}

export function isHostPermission(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 300) return false
    if (wildcards.has(value)) return true
    try {
        const url = new URL(value)
        return url.protocol === 'https:' && url.origin === value && !isIP(url.hostname) &&
            validHostname(url.hostname) &&
            !url.hostname.endsWith('.localhost') && !url.hostname.endsWith('.local')
    } catch {
        return false
    }
}

export function isFudanHost(hostname: string) {
    return hostname.endsWith('.fudan.edu.cn')
}

export function isFduholeHost(hostname: string) {
    return hostname.endsWith('.fduhole.com')
}

export function checkedTarget(input: string, hosts: readonly string[]) {
    const url = new URL(input)
    if (url.username || url.password || url.protocol !== 'https:' ||
        !hosts.some(rule => rule === url.origin || (!url.port && wildcards.get(rule)?.(url.hostname)))) {
        throw new Error('目标地址超出插件授权范围')
    }
    return url
}

export function cookieOriginAllowed(cookieUrl: string, cookieDomain: string | undefined, origins: Iterable<string>) {
    const host = new URL(cookieUrl).hostname
    const domain = cookieDomain?.replace(/^\./, '')
    for (const origin of origins) {
        const target = new URL(origin).hostname
        if (target === host || domain && (target === domain || target.endsWith('.' + domain))) return true
    }
    return false
}

export const identityOrigins = ['https://uis.fudan.edu.cn', 'https://id.fudan.edu.cn']

