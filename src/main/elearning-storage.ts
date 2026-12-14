import {lookup} from 'node:dns/promises'
import {ELEARNING} from './elearning'
import {publicIPv4, withinDeadline} from './plugin-network'

export async function storageAddress(hostname: string, signal: AbortSignal) {
    const resolve = (host: string) => withinDeadline(lookup(host, {family: 4, all: true}), signal)
    const addresses = await resolve(hostname)
    const direct = addresses.find(item => publicIPv4(item.address))
    if (direct) return direct.address
    const proxy = (item: { address: string }) => /^198\.(18|19)\./.test(item.address)
    if (addresses.length && addresses.every(proxy)) {
        const campus = await resolve(new URL(ELEARNING).hostname)
        if (campus.length && campus.every(proxy)) return addresses[0].address
    }
    throw new Error(`附件存储域名 ${hostname} 未解析到可用地址`)
}
