import {c0Control} from '../shared/control-characters.ts'

const keyLimit = 128

export function isStorageKey(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= keyLimit &&
        !c0Control.test(value) && value !== '__proto__' && value !== 'prototype' && value !== 'constructor'
}
