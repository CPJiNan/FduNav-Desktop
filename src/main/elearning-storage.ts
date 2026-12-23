import {ELEARNING} from './elearning'
import {resolveTarget} from './network/service'

export function storageAddress(url: URL, signal: AbortSignal) {
    return resolveTarget(url, signal, {
        addresses: 'prefer-public',
        fakeIpReference: new URL(ELEARNING).hostname
    })
}
