const safeResponseHeaders = new Set([
    'access-token',
    'content-encoding',
    'content-length',
    'content-type',
    'date',
    'etag',
    'last-modified',
    'location',
    'retry-after',
    'x-request-id',
])

export function responseHeaderNames(input: unknown): string[] {
    const names = new Set(['content-type'])
    if (input === undefined) return [...names]
    if (!Array.isArray(input) || input.length > 16) throw new Error('响应头未获准')
    for (const value of input) {
        if (typeof value !== 'string' || value.length > 64) throw new Error('响应头未获准')
        const name = value.toLowerCase()
        if (!safeResponseHeaders.has(name)) throw new Error('响应头未获准')
        names.add(name)
    }
    return [...names]
}

export function pickResponseHeaders(headers: Record<string, unknown>, names: readonly string[]): Record<string, string> {
    const normalized = new Map<string, unknown>()
    for (const [key, value] of Object.entries(headers)) normalized.set(key.toLowerCase(), value)
    const result = new Map<string, string>()
    for (const name of names) {
        if (!safeResponseHeaders.has(name)) continue
        const value = normalized.get(name)
        if (Array.isArray(value)) result.set(name, value.filter(item => typeof item === 'string').join(', '))
        else if (typeof value === 'string') result.set(name, value)
        else if (typeof value === 'number') result.set(name, String(value))
    }
    return Object.fromEntries(result)
}
