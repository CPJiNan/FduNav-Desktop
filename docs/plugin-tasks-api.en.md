# Proposal: plugin task execution decoupled from the page

## Problem

Plugin pages run inside an iframe. When the user navigates away, the frame is
destroyed, so timers started by the plugin disappear:

```
page timer -> frame destroyed -> no further requests
```

Meanwhile requests already handed to the main process may still succeed,
leaving the server with a record the plugin no longer knows about.

This is not a networking-permission problem: it is a **task lifetime** problem.

## Proposal

Give plugins a way to hand an asynchronous, cancellable job to the host and get
a task id back. The page only starts, inspects and cancels tasks.

```ts
interface PluginTasksAPI {
  start(input: {pluginId: string; type: string; input?: unknown}): Promise<Result<{taskId: string}>>
  list(pluginId: string): Promise<Result<TaskSnapshot[]>>
  get(input: {pluginId: string; taskId: string}): Promise<Result<TaskSnapshot | null>>
  cancel(input: {pluginId: string; taskId: string}): Promise<Result<{requested: boolean}>>
}

interface TaskSnapshot {
  taskId: string
  type: string
  state: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelling' | 'cancelled'
  createdAt: number
  startedAt?: number
  finishedAt?: number
  progress?: {step: number; total: number; label?: string; nextAt?: number}
  result?: unknown
  error?: string
  events?: {at: number; text: string}[]
}
```

## Semantics

- `start` returns immediately with a task id; the job runs in the main process.
  At most one running task per plugin per type.
- `list` returns snapshots for that plugin, including tasks started before the
  page was reloaded, so a page can reattach after navigation.
- `cancel` moves the task to `cancelling`, runs the plugin-registered cancel
  action, then `cancelled`. If the cancel action fails, the task becomes
  `failed` with the error text.
- `events` keeps only the most recent N entries.

## Host implementation notes

1. Registry `Map<taskId, TaskRecord>`; timers live in the main process and hold
   no reference to any `WebContents`.
2. Each task owns an `AbortController`; the executor translates abort into a
   domain-level cancel (e.g. calling an upstream "cancel" endpoint).
3. Tasks are scoped by `pluginId`; `list`/`get`/`cancel` must reject cross-plugin
   access.
4. On app quit, mark unfinished tasks `failed('app quit')` so the next launch
   does not show a task that runs forever.
5. Keep the last ~20 finished snapshots for "last result" display.

## Acceptance

1. Start a task, navigate away immediately, come back: `list()` shows the task
   `running` or already finished.
2. Reload the page: the same `taskId` is discovered, no duplicate task is created.
3. Cancel: state goes `cancelling` -> `cancelled`, and no further requests are
   issued.
4. Disabling the plugin or quitting the app terminates the task with a reason.

## Out of scope

Generic outbound HTTP for plugins is **not** requested here. This proposal only
covers task lifetime. Business-specific services (or a plugin-provided
background entry) can be designed separately.
