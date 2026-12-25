export function isFudanHost(hostname: string) {
    return hostname.endsWith('.fudan.edu.cn')
}

export function isFduholeHost(hostname: string) {
    return hostname.endsWith('.fduhole.com')
}

export function checkedTarget(input: string, origins: readonly string[]) {
    const url = new URL(input)
    if (url.username || url.password || url.protocol !== 'https:' ||
        !origins.includes(url.origin)) {
        throw new Error('目标地址不在当前会话范围内')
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
