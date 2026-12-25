import type {Result} from './accounts'

export type TaskState = 'running' | 'succeeded' | 'failed' | 'cancelling' | 'cancelled'

export interface TaskProgress {
    step: number
    total: number
    label?: string
    nextAt?: number
}

export interface TaskEvent {
    at: number
    text: string
}

export interface TaskSnapshot {
    taskId: string
    type: string
    state: TaskState
    createdAt: number
    startedAt?: number
    finishedAt?: number
    progress?: TaskProgress
    result?: unknown
    error?: string
    events?: TaskEvent[]
}

export interface TaskStartInput {
    pluginId: string
    type: string
    input?: unknown
}

export interface TaskRef {
    pluginId: string
    taskId: string
}

export interface PluginTasksAPI {
    start(input: TaskStartInput): Promise<Result<{ taskId: string }>>

    list(pluginId: string): Promise<Result<TaskSnapshot[]>>

    get(input: TaskRef): Promise<Result<TaskSnapshot | null>>

    cancel(input: TaskRef): Promise<Result<{ requested: boolean; error?: string }>>
}
