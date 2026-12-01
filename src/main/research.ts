import type {RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {Result} from '../shared/accounts'
import type {ForumCandidate} from '../shared/treehole'
import {
    type CampusLoginInput,
    type CampusState,
    type ResearchSettings,
    type ResearchSettingsInput,
    validateCampusLogin
} from '../shared/research'
import {CampusAuthService} from './campus-auth'
import {relatedTreeholeTags, scoreTreeholePosts} from './treehole-encoder'
import {CampusResearchService} from './campus-research'
import {ResearchSettingsService} from './research-settings'
import {secureStorage} from './secure-storage'

export interface ResearchServices {
    settings: ResearchSettingsService
    campus: CampusAuthService
}

export function registerResearchHandlers(db: AppDatabase, accounts: AccountService,
                                         register: RegisterBusinessHandler): ResearchServices {
    const settings = new ResearchSettingsService(db, secureStorage)
    const campus = new CampusAuthService(db, secureStorage)
    const forum = new CampusResearchService(campus, () => ({timeoutMs: 20_000, maxContentChars: 4000}))

    async function readForum<T>(read: (owner: string) => Promise<T>): Promise<Result<T>> {
        try {
            const owner = username()
            const data = await read(owner)
            if (owner !== username()) throw new Error('账号已变化，请刷新。')
            return {ok: true, data}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '树洞加载失败。'}
        }
    }
    function args(input: unknown) {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('树洞请求无效。')
        return input as Record<string, unknown>
    }
    register('treehole:posts', (_event, before) => readForum(owner => forum.listPosts(owner, before as string | null)))
    register('treehole:search-candidates', (_event, input) => readForum(owner => {
        const {query, accurate, offset, endTime} = args(input)
        return forum.searchCandidates(owner, query as string, accurate as boolean, offset as number, endTime as number | null)
    }))
    register('treehole:image', (_event, input) => readForum(owner => {
        if (typeof input !== 'string') throw new Error('树洞图片地址无效。')
        return forum.image(owner, input)
    }))
    register('treehole:score', (_event, input) => readForum(owner => {
        const {posts, interests} = args(input)
        return scoreTreeholePosts(owner, posts as ForumCandidate[], interests as string[])
    }))
    register('treehole:tags', (_event, input) => readForum(owner => {
        const {tags, interests} = args(input)
        return relatedTreeholeTags(owner, tags as string[], interests as string[])
    }))
    register('treehole:floors', (_event, input) => readForum(owner => {
        const {id, offset} = args(input)
        return forum.listFloors(owner, id as number, offset as number)
    }))

    function username() {
        const account = accounts.getState()
        if (account.status !== 'signed-in' || !account.username) throw new Error('请先登录账号。')
        return account.username
    }

    async function state(): Promise<CampusState> {
        return campus.state(username())
    }

    register('research:get', async (_event): Promise<Result<ResearchSettings>> => {
        try {
            return {ok: true, data: settings.get(await state())}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '无法读取旦挞设置。'}
        }
    })

    register('research:save', async (event, input: unknown): Promise<Result<ResearchSettings>> => {
        try {
            return {ok: true, data: await settings.save(input as ResearchSettingsInput, await state())}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '无法保存旦挞设置。'}
        } finally {
            if (input && typeof input === 'object' && 'searchApiKey' in input) {
                (input as { searchApiKey: string }).searchApiKey = ''
            }
        }
    })

    register('research:campus-login', async (event, input: unknown): Promise<Result<CampusState>> => {
        try {
            const user = username()
            const checked = validateCampusLogin(input as CampusLoginInput)
            if (!checked.ok) throw new Error(checked.error)
            return {ok: true, data: await campus.login(user, checked.data.email, checked.data.password)}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '无法登录旦挞。'}
        } finally {
            if (input && typeof input === 'object' && 'password' in input) {
                (input as { password: string }).password = ''
            }
        }
    })

    register('research:campus-logout', async (_event): Promise<Result<CampusState>> => {
        try {
            return {ok: true, data: await campus.logout(username())}
        } catch (error) {
            return {ok: false, error: error instanceof Error ? error.message : '无法退出旦挞。'}
        }
    })

    return {settings, campus}
}
