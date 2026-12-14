import {useState} from 'react'
import type {BuiltinSetting, PluginRoute, PluginSettingRoute} from '../../../shared/plugins'
import {AboutPanel} from '../AboutPanel'
import {AccountPanel} from '../AccountPanel'
import {DailySettingsPanel} from '../DailyReportPage'
import {GeneralPanel} from '../GeneralPanel'
import {LlmPanel} from '../LlmPanel'
import {MailPanel} from '../MailPanel'
import {MessagePreferencesPanel} from '../MessagePreferencesPanel'
import {NotificationSettingsPanel} from '../NotificationSettingsPanel'
import {ResearchPanel} from '../ResearchPanel'
import {SourcesPanel} from '../SourcesPanel'
import type {AppSetup} from '../useAppSetup'
import {PluginFrame} from './PluginFrame'
import type {PluginRuntime} from './runtime'

interface Props {
    runtime: PluginRuntime
    id: BuiltinSetting
    session: AppSetup
    onNavigate: (route: PluginRoute, pluginId: string) => void
    onOpenSettings: (route: PluginSettingRoute, pluginId: string) => void
}

function BuiltinSettings({runtime, id, session}: Pick<Props, 'runtime' | 'id' | 'session'>) {
    const {account, setAccount, setPreferences} = session
    switch (id) {
        case 'general':
            return <GeneralPanel runtime={runtime}/>
        case 'daily':
            return <DailySettingsPanel/>
        case 'notifications':
            return <NotificationSettingsPanel/>
        case 'account':
            return <AccountPanel account={account} onChange={setAccount}/>
        case 'messages':
            return <MessagePreferencesPanel requiredProfile={account?.status === 'signed-in'} onChange={setPreferences}/>
        case 'sources':
            return <SourcesPanel active/>
        case 'llm':
            return <LlmPanel active/>
        case 'research':
            return <ResearchPanel active/>
        case 'mail':
            return <MailPanel active campusUsername={account?.username ?? undefined}/>
        case 'about':
            return <AboutPanel/>
    }
}

export function SettingsView({runtime, id, session, onNavigate, onOpenSettings}: Props) {
    const spec = runtime.views.get(`settings.${id}`)
    const [view, setView] = useState<'plugin' | 'original' | 'failed'>('plugin')
    const [revision, setRevision] = useState(0)
    if (!session.tabAllowed(id)) return null
    const builtin = <BuiltinSettings key={session.account?.username} runtime={runtime} id={id} session={session}/>
    if (!spec) return builtin

    // Keep the port alive for showOriginal. Reopen the replacement with fresh settings on return.
    return <>
        {view !== 'failed' && <div className="plugin-settings-content" hidden={view === 'original'} inert={view === 'original'}>
            <PluginFrame key={revision} runtime={runtime} spec={spec} state={{setup: session.setup}}
                         onNavigate={onNavigate} onOpenSettings={onOpenSettings}
                         onShowOriginal={() => {
                             setView('original')
                         }} onError={() => {
                             setView('failed')
                         }}/>
        </div>}
        {view !== 'plugin' && <>
            <button className="secondary-button plugin-return-settings" type="button" onClick={() => {
                setRevision(current => current + 1)
                setView('plugin')
            }}>返回 {spec.manifest.name}</button>
            {builtin}
        </>}
    </>
}
