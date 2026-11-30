import type {BusinessContext, RegisterBusinessHandler} from './business-handlers'
import {dialog, shell} from 'electron'
import {writeFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import type {Result} from '../shared/accounts'
import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {MailDraft, MailOverview, MailQuery} from '../shared/mail'
import {secureStorage} from './secure-storage'
import {createMailTransport} from './mail-imap'
import {MailService} from './mail-service'
import {MailAccounts} from './mail-accounts'
import {MailClient} from './mail-client'
import {MailDrafts} from './mail-drafts'
import {verifyMailSmtp} from './mail-smtp'
import {MailError, safeMailError} from './mail-errors'

export function registerMailHandlers(db: AppDatabase, campus: AccountService, register: RegisterBusinessHandler) {
    const owner = () => {
        const account = campus.getState();
        return account.status === 'signed-in' ? account.username : null
    }
    const transport = createMailTransport()
    const accounts = new MailAccounts(db, secureStorage, async (account, signal) => {
        try {
            const session = await transport(account, signal)
            session.close()
        } catch (error) {
            throw safeMailError(error, '验证收信服务器（IMAP）')
        }
        if (account.smtp) await verifyMailSmtp(account, signal)
    }, owner)
    const drafts = new MailDrafts(db, secureStorage, accounts), client = new MailClient(accounts, drafts)
    const agent = new MailService(accounts, client, transport)
    const object = (input: unknown): Record<string, unknown> => {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new MailError('invalid_args', '请求格式无效。')
        return input as Record<string, unknown>
    }
    const overviewCache = new Map<string, { revision: number; data: MailOverview }>()
    const overviewPending = new Map<string, Promise<MailOverview>>()
    const forgetOverview = () => {
        try {
            overviewCache.delete(accounts.owner())
        } catch {
        }
    }

    function handle<T>(channel: string, action: (input: unknown, event: BusinessContext) => Promise<T> | T) {
        register(channel, async (event, input): Promise<Result<T>> => {
            try {
                accounts.owner();
                return {ok: true, data: await action(input, event)}
            } catch (error) {
                return {ok: false, error: error instanceof MailError ? error.message : '邮箱操作失败，请重试。'}
            } finally {
                if (input && typeof input === 'object') {
                    const credentials = input as { password?: unknown; smtp?: { password?: unknown } }
                    if (typeof credentials.password === 'string') credentials.password = ''
                    if (typeof credentials.smtp?.password === 'string') credentials.smtp.password = ''
                }
            }
        })
    }

    handle('mail:accounts', () => accounts.list())
    handle('mail:save-account', input => accounts.save(input))
    handle('mail:test-account', input => accounts.test(input))
    handle('mail:cancel-setup', () => accounts.cancelSetup())
    handle('mail:set-agent-access', input => {
        const value = object(input);
        return accounts.setAgentAccess(value.id as string, value.enabled as boolean)
    })
    handle('mail:remove-account', input => accounts.remove(input as string))
    handle('mail:folders', input => client.folders(input as string[] | undefined))
    handle('mail:messages', input => client.messages(input as MailQuery))
    handle('mail:overview', async (input: unknown) => {
        if (input !== undefined && typeof input !== 'boolean') throw new MailError('invalid_args', '邮件速览参数无效。')
        const owner = accounts.owner(), revision = accounts.revision(owner), cached = overviewCache.get(owner)
        if (input !== true && cached && cached.revision === revision &&
            Date.now() - Date.parse(cached.data.updatedAt) < 5 * 60_000) return cached.data
        const running = overviewPending.get(owner)
        if (running) return running
        const pending = (async (): Promise<MailOverview> => {
            if (!(await accounts.list()).length) {
                return {configured: false, items: [], errors: [], updatedAt: new Date().toISOString()}
            }
            const page = await client.messages({scope: 'inbox', limit: 3})
            return {configured: true, items: page.items, errors: page.errors, updatedAt: new Date().toISOString()}
        })()
        overviewPending.set(owner, pending)
        try {
            const data = await pending
            overviewCache.set(owner, {revision, data})
            return data
        } finally {
            overviewPending.delete(owner)
        }
    })
    handle('mail:message', async input => {
        const value = object(input),
            message = await client.message(value.id as string, value.markRead as boolean | undefined)
        forgetOverview()
        return message
    })
    handle('mail:set-flags', async input => {
        await client.flags(object(input) as { id: string; read?: boolean; starred?: boolean })
        forgetOverview()
        return null
    })
    handle('mail:trash', async input => {
        await client.trash(input as string)
        forgetOverview()
        return null
    })
    handle('mail:download-attachment', async (input, event) => {
        const value = object(input), username = accounts.owner()
        const output = value.path
        if (event.source === 'cli' && (typeof output !== 'string' || !isAbsolute(output))) {
            throw new MailError('invalid_args', '请提供附件保存位置的绝对路径。')
        }
        const attachment = await client.attachment(value.id as string, value.part as string)
        const parent = event.window
        const options = {
            defaultPath: attachment.name,
            properties: ['showOverwriteConfirmation'] as ('showOverwriteConfirmation')[]
        }
        try {
            if (event.source === 'cli' && typeof output === 'string') {
                accounts.owner(username)
                await writeFile(output, attachment.data, {mode: 0o600, flag: 'wx'})
                return {saved: true, path: output}
            }
            const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options)
            if (result.canceled || !result.filePath) return {saved: false}
            accounts.owner(username)
            await writeFile(result.filePath, attachment.data, {mode: 0o600})
            return {saved: true}
        } finally {
            attachment.data.fill(0)
        }
    })
    handle('mail:read-attachment', async input => {
        const value = object(input), attachment = await client.attachment(value.id as string, value.part as string)
        try {
            if (value.forForward !== undefined && typeof value.forForward !== 'boolean') throw new MailError('invalid_args', '附件参数无效。')
            if (attachment.data.length > (value.forForward ? 20 : 8) * 1024 * 1024) throw new MailError('invalid_args', '附件超过 8 MB，请下载后查看。')
            return {data: attachment.data.toString('base64'), name: attachment.name, type: attachment.type}
        } finally {
            attachment.data.fill(0)
        }
    })
    handle('mail:drafts', () => drafts.list())
    handle('mail:draft', input => drafts.get(input as string))
    handle('mail:save-draft', input => drafts.save(input))
    handle('mail:release-draft', input => client.releaseDraft(input as string))
    handle('mail:delete-draft', input => drafts.remove(input as string))
    handle('mail:send', input => client.send(object(input) as unknown as { draft: MailDraft; requestId: string }))
    handle('mail:open-link', async input => {
        if (typeof input !== 'string' || input.length > 4096) throw new MailError('invalid_args', '链接无效。')
        let url: URL
        try {
            url = new URL(input)
        } catch {
            throw new MailError('invalid_args', '链接无效。')
        }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new MailError('forbidden', '不支持打开这种链接。')
        await shell.openExternal(url.href);
        return null
    })
    return agent
}
