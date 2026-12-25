import {useCallback, useEffect, useState} from 'react'
import type {AccountState} from '../../shared/accounts'
import {type MessagePreferences, validateRequiredMessagePreferences} from '../../shared/message-preferences'
import type {BuiltinSetting, PluginViewState} from '../../shared/plugins'
import type {PluginRuntime} from './plugins/runtime'

export type AppSetup = ReturnType<typeof useAppSetup>

export function useAppSetup(runtime: PluginRuntime) {
    const [account, updateAccount] = useState<AccountState | null | undefined>(window.fdunav?.host.accounts ? undefined : null)
    const [preferences, setPreferences] = useState<MessagePreferences | null>()
    const setAccount = useCallback((value: AccountState) => {
        updateAccount(value)
        setPreferences(undefined)
    }, [])

    useEffect(() => {
        let active = true
        void window.fdunav?.host.accounts?.getState().then(result => {
            if (active) updateAccount(current => current === undefined && result.ok ? result.data : current ?? null)
        }).catch(() => {
            if (active) updateAccount(current => current ?? null)
        })
        return () => {
            active = false
        }
    }, [])

    useEffect(() => {
        if (account?.status !== 'signed-in') return
        const api = window.fdunav?.host.messagePreferences
        if (!api) {
            setPreferences(null)
            return
        }
        let active = true
        const unsubscribe = api.onChanged(setPreferences)
        void api.get().then(result => {
            if (active) setPreferences(current => current === undefined && result.ok ? result.data : current ?? null)
        }).catch(() => {
            if (active) setPreferences(current => current ?? null)
        })
        return () => {
            active = false
            unsubscribe()
        }
    }, [account])

    useEffect(() => window.fdunav?.host.accounts.onChanged(account => {
        runtime.reset()
        setAccount(account)
    }), [runtime, setAccount])

    const loading = account === undefined || (account?.status === 'signed-in' && preferences === undefined)
    const needsLogin = !!window.fdunav?.host.accounts && !loading && account?.status !== 'signed-in'
    const needsPreferences = account?.status === 'signed-in' && !loading && !validateRequiredMessagePreferences(preferences).ok
    const setup: PluginViewState['setup'] = needsLogin ? 'login' : needsPreferences ? 'preferences' : undefined

    function tabAllowed(id: BuiltinSetting | 'plugins') {
        if (id === 'plugins' || id === 'about' || id === 'account') return true
        return !loading && !needsLogin && (!needsPreferences || id === 'messages')
    }

    return {account: account ?? null, preferences, setAccount, setPreferences, loading, setup, tabAllowed}
}
