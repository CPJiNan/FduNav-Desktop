export const forumOrigin = 'https://forum.fduhole.com'
export const forumPath = /^\/(?:floors\/search|holes|holes\/[1-9][0-9]{0,18}(?:\/floors)?)$/
export const forumImageExtension = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i

const forumQueryKeys = new Set([
    'order', 'offset', 'size', 'search', 'accurate', 'end_time', 'sort', 'order_by'
])

export function isForumRead(url: URL) {
    if (url.origin !== forumOrigin || url.hash || !url.pathname.startsWith('/api/')) return false
    const path = url.pathname.slice(4)
    return forumPath.test(path) && [...url.searchParams.keys()].every(key => forumQueryKeys.has(key))
}

export function parseResponseBody(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return text
    }
}
