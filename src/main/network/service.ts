import {lookup} from 'node:dns/promises'
import {BlockList, isIPv4} from 'node:net'
import {awaitWithAbort} from '../abortable.ts'

export const courseAssets = 'https://cdn-fudan.demo.supwisdom.com'

const campusOrigins = new Set([
    'https://xk.fudan.edu.cn',
    'https://uis.fudan.edu.cn',
    'https://id.fudan.edu.cn',
    'https://elearning.fudan.edu.cn'
])

const restricted = new BlockList()
for (const subnet of [
    '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
    '172.16.0.0/12', '192.0.0.0/16', '192.88.99.0/24', '192.168.0.0/16',
    '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3'
]) {
    const [address, prefix] = subnet.split('/')
    restricted.addSubnet(address, Number(prefix))
}

function publicIPv4(address: string) {
    return isIPv4(address) && !restricted.check(address)
}

function privateIPv4(address: string) {
    const [a, b] = address.split('.').map(Number)
    return isIPv4(address) && (a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168)
}

function fakeIPv4(address: string) {
    return isIPv4(address) && /^198\.(18|19)\./.test(address)
}

async function resolveIPv4(host: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const records = await awaitWithAbort(lookup(host, {family: 4, all: true}), signal)
    signal.throwIfAborted()
    if (!records.length) throw new Error('DNS 未返回 IPv4 地址')
    return records.map(record => record.address)
}

export async function resolveTarget(url: URL, signal: AbortSignal, storage?: URL) {
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('目标地址未获准')
    const addresses = await resolveIPv4(url.hostname, signal)
    if (storage) {
        const direct = addresses.find(publicIPv4)
        if (direct) return direct
    }
    const campus = !storage && campusOrigins.has(url.origin)
    if (addresses.every(ip => publicIPv4(ip) || campus && privateIPv4(ip))) return addresses[0]
    if ((campus || storage || url.origin === courseAssets) && addresses.every(fakeIPv4)) {
        const reference = storage?.hostname ?? (url.hostname === 'uis.fudan.edu.cn' ? 'id.fudan.edu.cn' : 'uis.fudan.edu.cn')
        const peers = await resolveIPv4(reference, signal)
        if (peers.every(fakeIPv4)) return addresses[0]
    }
    throw new Error('目标网络未获准')
}
