import type {NetworkPolicy} from './service'

const login = 'https://uis.fudan.edu.cn'
const identity = 'https://id.fudan.edu.cn'
const selection = 'https://xk.fudan.edu.cn'
export const identityOrigins = [login, identity] as const

const reference = new URL(login).hostname
const campus: NetworkPolicy = {addresses: 'public-or-private', fakeIpReference: reference}
const defaults: NetworkPolicy = {addresses: 'public'}
const policies = new Map<string, NetworkPolicy>([
    [login, {...campus, fakeIpReference: new URL(identity).hostname}],
    [identity, campus],
    [selection, campus],
    ['https://elearning.fudan.edu.cn', campus]
])

export function originPolicy(origin: string) {
    return policies.get(origin) ?? defaults
}

export interface ResourceRule {
    readonly page: string
    readonly origin: string
    readonly types: ReadonlySet<string>
    readonly policy: NetworkPolicy
}

export const resourceRules: readonly ResourceRule[] = [{
    page: selection,
    origin: 'https://cdn-fudan.demo.supwisdom.com',
    types: new Set(['script', 'stylesheet', 'image', 'font', 'media']),
    policy: {addresses: 'public', fakeIpReference: reference}
}]
