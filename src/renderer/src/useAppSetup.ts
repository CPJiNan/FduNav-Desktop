import {useCallback, useEffect, useState} from 'react'
import type {AccountState} from '../../shared/accounts'
import {type MessagePreferences, validateRequiredMessagePreferences} from '../../shared/message-preferences'
import type {BuiltinSetting, PluginViewState} from '../../shared/plugins'
import type {PluginRuntime} from './plugins/runtime'

export type AppSetup = ReturnType<typeof useAppSetup>

// Both the built-in shell and a theme's settings slot enforce the same prerequisites.
// Undefined means the lookup is pending. A failed lookup must not unlock other tabs.
export function useAppSetup(runtime: PluginRuntime) {
    const [account, updateAccount] = useState<AccountState | null | undefined>(window.accounts ? undefined : null)
    const [preferences, setPreferences] = useState<MessagePreferences | null>()
    const setAccount = useCallback((value: AccountState) => {
        updateAccount(value)
        setPreferences(undefined)
    }, [])

    useEffect(() => {
        let active = true
        void window.accounts?.getState().then(result => {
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
        const api = window.messagePreferences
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

    useEffect(() => runtime.onServiceChange(change => {
        if (change.type === 'account') setAccount(change.value)
        else setPreferences(change.value)
    }), [runtime, setAccount])

    const loading = account === undefined || (account?.status === 'signed-in' && preferences === undefined)
    const needsLogin = !!window.accounts && !loading && account?.status !== 'signed-in'
    const needsPreferences = account?.status === 'signed-in' && !loading && !validateRequiredMessagePreferences(preferences).ok
    const setup: PluginViewState['setup'] = needsLogin ? 'login' : needsPreferences ? 'preferences' : undefined

    function tabAllowed(id: BuiltinSetting | 'plugins') {
        if (id === 'plugins' || id === 'about' || id === 'account') return true
        return !loading && !needsLogin && (!needsPreferences || id === 'messages')
    }

    return {account: account ?? null, preferences, setAccount, setPreferences, loading, setup, tabAllowed}
}
