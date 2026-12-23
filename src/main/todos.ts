import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {Result} from '../shared/accounts'
import type {Todo, TodosAPI} from '../shared/todos'
import {TodoError, TodoService} from './todo-service'
import {TodoReminderService} from './todo-reminders'
import {assignmentTodo, fetchAssignments, isUnfinishedAssignment} from './elearning'
import {AuthError} from './fudan-auth'

export function registerTodoHandlers(db: AppDatabase, accounts: AccountService,
                                     register: RegisterBusinessHandler, onReminderClick: () => void) {
    const service = new TodoService(db)
    const reminders = new TodoReminderService(db, onReminderClick)

    function handle<T>(channel: string, action: (username: string, input: unknown) => T) {
        register(channel, (event, input): Result<T> => {
            try {
                const account = accounts.getState()
                if (account.status !== 'signed-in' || !account.username) return {ok: false, error: '请先登录账号。'}
                return {ok: true, data: action(account.username, input)}
            } catch (error) {
                return {ok: false, error: error instanceof TodoError ? error.message : '待办操作失败，请重试。'}
            }
        })
    }

    handle('todos:list', username => db.getTodos(username))

    let syncing: Promise<{ todos: Todo[]; total: number; syncedAt: string }> | null = null
    let syncingOwner = ''

    async function refresh(event: BusinessContext, interactive = event.source === 'renderer'): ReturnType<TodosAPI['syncElearning']> {
        try {
            const account = accounts.getState()
            if (account.status !== 'signed-in' || !account.username) throw new AuthError('请先登录账号。')
            const username = account.username
            const owner = `${username}:${account.lastLogin}`
            if (syncing && syncingOwner !== owner) throw new AuthError('账号已变化，请稍后重试。')
            if (!syncing) {
                syncingOwner = owner
                syncing = (async () => {
                    const rows = await accounts.withServiceSession(fetchAssignments,
                        event.window ?? undefined, interactive)
                    const current = accounts.getState()
                    if (current.status !== 'signed-in' || `${current.username}:${current.lastLogin}` !== owner) {
                        throw new AuthError('账号已变化，请重新同步。')
                    }
                    const syncedAt = new Date().toISOString()
                    const existing = db.getTodos(username)
                    const bySource = new Map<string, typeof existing[number]>(existing.flatMap(todo => todo.elearning
                        ? [[`${todo.elearning.courseId}:${todo.elearning.assignmentId}`, todo] as const] : []))
                    db.transaction(() => {
                        for (const {course, assignment, submission} of rows) {
                            if (!isUnfinishedAssignment(submission)) continue
                            const courseId = String(course.id), assignmentId = String(assignment.id)
                            if (db.hasElearningImport(username, courseId, assignmentId)) continue
                            const key = `${courseId}:${assignmentId}`
                            const previous = bySource.get(key)
                            if (previous) {
                                db.markElearningImport(username, courseId, assignmentId, syncedAt)
                                continue
                            }
                            const todo = assignmentTodo(course, assignment, submission, undefined, db.getTodoDefaultReminder(), syncedAt)
                            db.saveTodo(username, todo)
                            db.markElearningImport(username, courseId, assignmentId, syncedAt)
                            db.afterCommit(() => {
                                reminders.changed(username, todo.id);
                            })
                        }
                    })
                    const todos = db.getTodos(username)
                    return {todos, total: todos.length, syncedAt}
                })().finally(() => {
                    syncing = null
                })
            }
            return {ok: true, data: await syncing}
        } catch (error) {
            return {
                ok: false, error: error instanceof AuthError ? error.message :
                    '同步 eLearning 失败，已有待办已保留。请检查网络或重新认证后重试。'
            }
        }
    }

    register('todos:sync-elearning', (event, interactive) => refresh(event, interactive === true))

    register('todos:open-elearning', async (event, id: unknown) => {
        try {
            const account = accounts.getState()
            if (account.status !== 'signed-in' || !account.username) throw new AuthError('请先登录账号。')
            const todo = typeof id === 'string' ? db.getTodo(account.username, id) : null
            if (!todo?.elearning) throw new AuthError('作业不存在，请重新同步。')
            await accounts.openPageWithBrowser(todo.elearning.url, event.window ?? undefined)
            return {ok: true, data: null}
        } catch {
            return {ok: false, error: '无法打开作业，请登录后重试。'}
        }
    })

    function save(username: string, input: unknown) {
        const todo = service.save(username, input)
        db.afterCommit(() => {
            reminders.changed(username, todo.id);
        })
        return todo
    }

    handle('todos:save', save)

    function remove(username: string, input: unknown) {
        const result = service.remove(username, input)
        db.afterCommit(() => {
            reminders.changed(username, input as string);
        })
        return result
    }

    handle('todos:remove', remove)

    function restore(username: string, todo: Todo) {
        if (db.getTodo(username, todo.id)) throw new TodoError('待办已存在，无法恢复。')
        db.saveTodo(username, todo)
        db.afterCommit(() => {
            reminders.changed(username, todo.id);
        })
    }

    return {save, remove, restore, refresh}
}
