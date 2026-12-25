import {randomUUID} from 'node:crypto'
import type {TaskEvent, TaskProgress, TaskSnapshot} from '../shared/plugin-tasks'

interface TaskRecord extends TaskSnapshot {
    pluginId: string
    events: TaskEvent[]
    cancelTimer?: ReturnType<typeof setTimeout>
}

const eventLimit = 200
const finishedRetention = 20
const tasks = new Map<string, TaskRecord>()

function snapshot(record: TaskRecord): TaskSnapshot {
    const {pluginId: _plugin, cancelTimer: _timer, events, ...state} = record
    return {...state, events: events.slice(-50)}
}

function pushEvent(record: TaskRecord, text: string) {
    record.events.push({at: Date.now(), text})
    if (record.events.length > eventLimit) record.events.splice(0, record.events.length - eventLimit)
}

function settle(record: TaskRecord, outcome: 'succeeded' | 'failed' | 'cancelled', detail?: unknown) {
    if (record.finishedAt !== undefined) return
    clearTimeout(record.cancelTimer)
    delete record.cancelTimer
    record.state = record.state === 'cancelling' ? 'cancelled' : outcome
    if (record.state === 'failed') record.error = typeof detail === 'string' ? detail : '执行失败。'
    if (record.state === 'succeeded') record.result = detail
    record.finishedAt = Date.now()
    pushEvent(record, record.state === 'succeeded' ? '完成' : record.state === 'cancelled' ? '已取消' : `失败：${record.error}`)
    tasks.delete(record.taskId)
    tasks.set(record.taskId, record)
    const finished = [...tasks.values()].filter(task => task.pluginId === record.pluginId && task.finishedAt !== undefined)
    for (const old of finished.slice(0, -finishedRetention)) tasks.delete(old.taskId)
}

function ownedTask(pluginId: string, taskId: string) {
    const task = tasks.get(taskId)
    if (!task || task.pluginId !== pluginId) throw new Error('找不到该插件的任务。')
    return task
}

export function startTask(pluginId: string, type: string): { taskId: string } {
    if ([...tasks.values()].some(item => item.pluginId === pluginId && item.type === type && item.finishedAt === undefined)) {
        throw new Error('已有同类任务在执行，先取消或等待完成。')
    }
    const record: TaskRecord = {
        taskId: randomUUID(),
        pluginId,
        type,
        state: 'running',
        startedAt: Date.now(),
        createdAt: Date.now(),
        events: []
    }
    tasks.set(record.taskId, record)
    pushEvent(record, '插件后台开始执行')
    return {taskId: record.taskId}
}

export function progressTask(pluginId: string, taskId: string, progress: TaskProgress | null | undefined): void {
    const task = ownedTask(pluginId, taskId)
    if (task.state !== 'running') throw new Error('只能更新正在执行的任务。')
    if (!progress || !Number.isFinite(progress.step) || !Number.isFinite(progress.total) ||
        progress.step < 0 || progress.total < progress.step ||
        (progress.label !== undefined && typeof progress.label !== 'string') ||
        (progress.nextAt !== undefined && (!Number.isFinite(progress.nextAt) || progress.nextAt < 0))) {
        throw new Error('任务进度无效。')
    }
    task.progress = {step: progress.step, total: progress.total, label: progress.label, nextAt: progress.nextAt}
}

export function finishTask(pluginId: string, taskId: string, outcome: { result?: unknown; error?: string }): void {
    const task = ownedTask(pluginId, taskId)
    if (task.finishedAt !== undefined) return
    if (task.state !== 'running' && task.state !== 'cancelling') throw new Error('任务未执行。')
    if (outcome.error !== undefined && (typeof outcome.error !== 'string' || !outcome.error.trim() || outcome.result !== undefined)) {
        throw new Error('任务结果无效。')
    }
    settle(task, outcome.error === undefined ? 'succeeded' : 'failed', outcome.error ?? outcome.result)
}

export function listTasks(pluginId: string): TaskSnapshot[] {
    return [...tasks.values()].filter(task => task.pluginId === pluginId).reverse()
        .sort((a, b) => b.createdAt - a.createdAt).map(snapshot)
}

export function getTask(pluginId: string, taskId: string): TaskSnapshot | null {
    const task = tasks.get(taskId)
    return task?.pluginId === pluginId ? snapshot(task) : null
}

export function cancelTask(pluginId: string, taskId: string): { requested: boolean } {
    const task = tasks.get(taskId)
    if (!task || task.pluginId !== pluginId || task.finishedAt !== undefined) return {requested: false}
    if (task.state !== 'cancelling') {
        task.state = 'cancelling'
        pushEvent(task, '收到取消请求')
        task.cancelTimer = setTimeout(() => {
            settle(task, 'cancelled')
        }, 5_000)
        task.cancelTimer.unref()
    }
    return {requested: true}
}

export function closePluginTasks(pluginId: string, reason: string, forget = false) {
    for (const task of [...tasks.values()]) {
        if (task.pluginId !== pluginId) continue
        settle(task, 'failed', reason)
        if (forget) tasks.delete(task.taskId)
    }
}

export function reconcilePluginTasks(installed: ReadonlyMap<string, boolean>) {
    for (const id of new Set([...tasks.values()].map(task => task.pluginId))) {
        if (!installed.get(id)) closePluginTasks(id, '插件已停用。', !installed.has(id))
    }
}

export function closeAllTasks(reason = '应用退出') {
    for (const task of [...tasks.values()]) {
        settle(task, 'failed', reason)
    }
}
