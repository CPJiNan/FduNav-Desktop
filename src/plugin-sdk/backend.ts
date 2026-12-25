import type {Result} from '../shared/accounts'
import type {OverrideInput, OverrideName, OverrideReturn} from '../shared/host'
import type {TaskProgress} from '../shared/plugin-tasks'
import type {createContext} from './context'

export type TaskHandler = (input: unknown, task: {
    taskId: string
    signal: AbortSignal
    progress(value: TaskProgress): Promise<Result<void>>
}) => Promise<Result<unknown>>

export type Provider = (...args: never[]) => Promise<Result<unknown>>
export type Override<K extends OverrideName> = (input: OverrideInput<K>,
                                                next: (input?: OverrideInput<K>) => OverrideReturn<K>) => OverrideReturn<K>

type Context = ReturnType<typeof createContext>
export type BackendContext = Context & {
    storage: { directory: string }
    plugin: { signal: AbortSignal; directory: string }
    services: {
        expose<T extends Record<string, Provider>>(services: T): void
        override<K extends OverrideName>(name: K, handler: Override<K>): void
        provideDailyReport(handler: (username: string) => Promise<Result<string | null>>): void
    }
    tasks: { register(name: string, handler: TaskHandler): void }
}

export type Activate = (ctx: BackendContext) => void | (() => void | Promise<void>) |
    Promise<void | (() => void | Promise<void>)>
