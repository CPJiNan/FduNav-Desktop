import {isIP} from 'node:net'

export function isHostPermission(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 300) return false
    if (value === 'https://*.fudan.edu.cn') return true
    try {
        const url = new URL(value)
        return url.protocol === 'https:' && url.origin === value && !isIP(url.hostname) &&
            /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) &&
            !url.hostname.endsWith('.localhost') && !url.hostname.endsWith('.local')
    } catch {
        return false
    }
}

export function checkedTarget(input: string, hosts: readonly string[]) {
    const url = new URL(input)
    if (url.username || url.password || url.protocol !== 'https:' || !hosts.some(rule => rule === url.origin ||
        (rule === 'https://*.fudan.edu.cn' && !url.port && url.hostname.endsWith('.fudan.edu.cn')))) {
        throw new Error('目标地址超出插件授权范围')
    }
    return url
}

export const balanceResource = 'https://ecard.fudan.edu.cn/epay/myepay/index'
export const cardOrigin = new URL(balanceResource).origin
export const identityOrigins = ['https://uis.fudan.edu.cn', 'https://id.fudan.edu.cn']

