import {ELEARNING} from './elearning'
import {resolveTarget} from './network/service'

export function storageAddress(url: URL, signal: AbortSignal) {
    return resolveTarget(url, signal, new URL(ELEARNING))
}
