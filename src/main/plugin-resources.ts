import {floorRecord, threadRecord} from './campus-research'
import {parseCampusCardBalance} from './campus-card-parser'
import {balanceResource} from './plugin-hosts'

export function protectedResource(url: URL) {
    if (url.href === balanceResource) return {
        provider: 'fudan-uis' as const,
        project: (text: string) => ({balance: parseCampusCardBalance(text)})
    }
    if (url.origin !== 'https://forum.fduhole.com' || url.hash ||
        [...url.searchParams.keys()].some(key => !['search', 'offset', 'size'].includes(key)) ||
        !/^\/api\/(floors\/search|holes\/[1-9]\d{0,18}(\/floors)?)$/.test(url.pathname)) return null
    return {
        provider: 'campus-forum' as const,
        project: (text: string) => {
            let data: unknown
            try {
                data = JSON.parse(text)
            } catch {
                throw new Error('社区响应格式无效')
            }
            if (/\/holes\/\d+$/.test(url.pathname)) {
                const thread = threadRecord(data)
                if (thread) return thread
            } else if (Array.isArray(data)) {
                const floors = data.map(floorRecord)
                if (floors.every(row => row !== null)) return floors.filter(row => !row.deleted)
            }
            throw new Error('社区资源格式无效')
        }
    }
}
