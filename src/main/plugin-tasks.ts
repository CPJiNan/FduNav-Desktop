import {randomUUID} from 'node:crypto'
import type {TaskEvent, TaskProgress, TaskSnapshot, TaskState} from '../shared/plugin-tasks'

interface TaskRecord {
    taskId: string
    pluginId: string
    type: string
    state: TaskState
    createdAt: number
    startedAt?: number
    finishedAt?: number
    progress?: TaskProgress
    result?: unknown
    error?: string
    events: TaskEvent[]
    input?: unknown
    cancelRequested: boolean
    settled: boolean
}

const eventLimit = 200
const finishedRetention = 20
const activeStates: TaskState[] = ['queued', 'pending', 'running', 'cancelling']

const tasks = new Map<string, TaskRecord>()

function snapshot(record: TaskRecord): TaskSnapshot {
    return {
        taskId: record.taskId,
        type: record.type,
        state: record.state,
        createdAt: record.createdAt,
        startedAt: record.startedAt,
        finishedAt: record.finishedAt,
        progress: record.progress,
        result: record.result,
        error: record.error,
        events: record.events.slice(-50)
    }
}

function pushEvent(record: TaskRecord, text: string) {
    record.events.push({at: Date.now(), text})
    if (record.events.length > eventLimit) record.events.splice(0, record.events.length - eventLimit)
}

function prune(pluginId: string) {
    const finished = [...tasks.values()]
        .filter(item => item.pluginId === pluginId && item.finishedAt)
        .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
    for (const item of finished.slice(finishedRetention)) tasks.delete(item.taskId)
}

function settle(record: TaskRecord, outcome: 'succeeded' | 'failed' | 'cancelled', detail?: unknown) {
    if (record.settled) return
    record.settled = true
    const final = record.cancelRequested && outcome !== 'succeeded' ? 'cancelled' : outcome
    record.state = final
    if (final === 'failed') record.error = typeof detail === 'string' ? detail : '执行失败。'
    else if (final === 'succeeded' && detail !== undefined) record.result = detail
    record.finishedAt = Date.now()
    pushEvent(record, final === 'succeeded' ? '完成' : final === 'cancelled' ? '已取消' : `失败：${record.error ?? ''}`)
    prune(record.pluginId)
}

export function startTask(pluginId: string, type: string, input: unknown): { taskId: string } {
    const running = [...tasks.values()].find(item => item.pluginId === pluginId && item.type === type &&
        activeStates.includes(item.state))
    if (running) throw new Error('已有同类任务在执行，先取消或等待完成。')

    const record: TaskRecord = {
        taskId: randomUUID(),
        pluginId,
        type,
        state: 'queued',
        createdAt: Date.now(),
        events: [],
        input,
        cancelRequested: false,
        settled: false
    }
    tasks.set(record.taskId, record)
    pushEvent(record, '等待插件工作页领取')
    return {taskId: record.taskId}
}

export function takeTask(pluginId: string): { taskId: string; type: string; input: unknown } | null {
    const record = [...tasks.values()]
        .filter(item => item.pluginId === pluginId && item.state === 'queued')
        .sort((a, b) => a.createdAt - b.createdAt)[0]
    if (!record) return null
    record.state = 'running'
    record.startedAt = Date.now()
    pushEvent(record, '插件工作页已领取')
    return {taskId: record.taskId, type: record.type, input: record.input}
}

export function progressTask(pluginId: string, taskId: string, progress: TaskProgress): void {
    const record = tasks.get(taskId)
    if (!record || record.pluginId !== pluginId || record.finishedAt) return
    record.progress = progress
}

export function finishTask(pluginId: string, taskId: string, outcome: { result?: unknown; error?: string }): void {
    const record = tasks.get(taskId)
    if (!record || record.pluginId !== pluginId) return
    settle(record, outcome.error ? 'failed' : 'succeeded', outcome.error ?? outcome.result)
}

export function listTasks(pluginId: string): TaskSnapshot[] {
    return [...tasks.values()]
        .filter(item => item.pluginId === pluginId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(snapshot)
}

export function getTask(pluginId: string, taskId: string): TaskSnapshot | null {
    const record = tasks.get(taskId)
    if (!record || record.pluginId !== pluginId) return null
    return snapshot(record)
}

export function cancelTask(pluginId: string, taskId: string): { requested: boolean; error?: string } {
    const record = tasks.get(taskId)
    if (!record || record.pluginId !== pluginId) return {requested: false}
    if (record.finishedAt) return {requested: false}
    record.cancelRequested = true
    if (record.state === 'queued' && !record.startedAt) {
        settle(record, 'cancelled')
        return {requested: true}
    }
    record.state = 'cancelling'
    pushEvent(record, '收到取消请求')
    setTimeout(() => settle(record, 'cancelled'), 5_000)
    return {requested: true}
}

export function closeAllTasks(reason = '应用退出'): void {
    for (const record of tasks.values()) {
        if (record.finishedAt) continue
        record.settled = true
        record.state = 'failed'
        record.error = reason
        record.finishedAt = Date.now()
        pushEvent(record, reason)
    }
}
