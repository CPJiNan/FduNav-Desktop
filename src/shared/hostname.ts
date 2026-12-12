export function validHostLabel(label: string): boolean {
    return /^[a-z0-9-]{1,63}$/i.test(label) && !label.startsWith('-') && !label.endsWith('-')
}
