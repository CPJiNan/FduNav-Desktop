import type {RegisterBusinessHandler} from './business-handlers'
import type {AppDatabase} from './database'
import type {AccountService} from './accounts'
import type {Result} from '../shared/accounts'
import {
    type CampusLoginInput,
    type CampusState,
    type ResearchSettings,
    type ResearchSettingsInput,
    validateCampusLogin
} from '../shared/research'
import {CampusAuthService} from './campus-auth'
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
