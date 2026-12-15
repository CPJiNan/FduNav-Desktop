import type {Result} from './accounts'

export interface AppInfo {
    version: string
    repository: string
}

export interface AppInfoAPI {
    get(): Promise<Result<AppInfo>>

    openRepository(): Promise<Result<void>>
}

export interface AppUpdate {
    status: 'current' | 'available' | 'commits' | 'custom' | 'different' | 'unknown'
    source: 'build' | 'main'
    limited: boolean
    localChanges: boolean
    current?: string
    latest: string
}

export interface AppUpdatesAPI {
    check(): Promise<Result<AppUpdate>>

    openBuilds(): Promise<Result<void>>
}
