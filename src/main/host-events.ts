import {EventEmitter} from 'node:events'

export const hostEvents = new EventEmitter<{ change: [channel: string, value?: unknown] }>()
