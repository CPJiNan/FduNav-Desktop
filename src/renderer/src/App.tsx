import {type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState} from 'react'
import {Icon} from './Icon'
import {WindowTitlebar} from './WindowTitlebar'
import {NoticesPage} from './NoticesPage'
import {CalendarPage} from './CalendarPage'
import {TodosPage} from './TodosPage'
import {MailboxPage} from './MailboxPage'
import {SummaryQueuePanel} from './SummaryQueuePanel'
import {DailyReportPage} from './DailyReportPage'
import {DashboardPage} from './DashboardPage'
import {ChatPage} from './ChatPage'
import {PluginFrame} from './plugins/PluginFrame'
import {PluginPanel} from './plugins/PluginPanel'
import {SettingsView} from './plugins/SettingsView'
import {type AppSetup, useAppSetup} from './useAppSetup'
import type {PluginRuntime} from './plugins/runtime'
import type {Notice} from '../../shared/notices'
import type {CalendarView} from '../../shared/calendar'
import type {MailItem} from '../../shared/mail'
import type {WidgetNavigateEvent} from '../../shared/plugin-widgets'
import {
    type BuiltinPage,
    type BuiltinSetting,
    builtinSettingLabels,
    isPluginSettingRoute,
    pluginBuiltinPages,
    pluginBuiltinSettings,
    type PluginRoute,
    type PluginSettingRoute,
    type PluginView,
    type PluginViewState
} from '../../shared/plugins'
import {isSidebarItemId, type SidebarItemId, type SidebarItemKey} from '../../shared/general-settings'
import {applySidebarItems, loadSidebarItems, onSidebarItemsChange, readSidebarItems} from './sidebar'
import './styles/app.css'

const tabs = [
    {id: 'general', icon: 'settings'},
    {id: 'daily', icon: 'news'},
    {id: 'notifications', icon: 'notices'},
    {id: 'account', icon: 'user'},
    {id: 'messages', icon: 'tag'},
    {id: 'sources', icon: 'folder'},
    {id: 'llm', icon: 'processor'},
    {id: 'research', icon: 'cup'},
    {id: 'mail', icon: 'mail'},
    {id: 'plugins', icon: 'puzzle'},
    {id: 'about', icon: 'info'},
] as const
type Tab = typeof tabs[number]['id']

type RailItem = { label: string; icon: ComponentProps<typeof Icon>['name'] }

const railItems: Record<SidebarItemId, RailItem> = {
    daily: {label: '日报', icon: 'news'},
    dashboard: {label: '仪表盘', icon: 'dashboard'},
    notices: {label: '通知', icon: 'notices'},
    chat: {label: '聊天', icon: 'chat'},
    mail: {label: '邮箱', icon: 'mail'},
    calendar: {label: '日历', icon: 'calendar'},
    todos: {label: '待办', icon: 'todo'},
}

interface AppProps {
    runtime: PluginRuntime
    openPlugins?: boolean
    pluginTab?: 'local' | 'market'
    managerRequest?: { tab: 'local' | 'market'; seq: number } | null
    navigateRequest?: (WidgetNavigateEvent & { seq: number }) | null
    pluginStartupError?: string
    onReturnToApplication?: (route?: PluginRoute, pluginId?: string) => void
}

export default function App(props: AppProps) {
    const session = useAppSetup(props.runtime)
    return <AppWithSetup {...props} session={session}/>
}

export function AppWithSetup({
                                 runtime, session, openPlugins = false, pluginTab = 'local', managerRequest,
                                 navigateRequest, pluginStartupError, onReturnToApplication
                             }: AppProps & { session: AppSetup }) {
    const [settings, setSettings] = useState(openPlugins || isPluginSettingRoute(navigateRequest?.route))
    const [page, setPage] = useState<BuiltinPage | `plugin.${string}`>('dashboard')
    const [sidebarItems, setSidebarItems] = useState(readSidebarItems)
    const [noticeToOpen, setNoticeToOpen] = useState<Notice | null>(null)
    const [mailToOpen, setMailToOpen] = useState<MailItem | null>(null)
    const [calendarInitialView, setCalendarInitialView] = useState<CalendarView>('week')
    const [tab, setTab] = useState<Tab>(() => isPluginSettingRoute(navigateRequest?.route)
        ? navigateRequest.route.slice(9) as BuiltinSetting : openPlugins ? 'plugins' : 'general')
    const {account, preferences, loading, setup, tabAllowed} = session
    const [unreadState, setUnreadState] = useState<{ username: string | null; unread: boolean }>({
        username: null,
        unread: false
    })
    const hasUnread = account?.status === 'signed-in' && unreadState.username === account.username && unreadState.unread
    const needsLogin = setup === 'login'
    const needsPreferences = setup === 'preferences'
    const needsSetup = !!setup
    const pluginPage = runtime.pages.get(page)
    const showSettings = !!onReturnToApplication || settings || (needsSetup && !pluginPage)
    const canShowPage = !loading && !needsSetup
    const showNoticesPage = !showSettings && page === 'notices'
    const showCalendarPage = !showSettings && page === 'calendar'
    const showTodosPage = !showSettings && page === 'todos'
    const showDashboardPage = !showSettings && page === 'dashboard'
    const showChatPage = !showSettings && page === 'chat'
    const showMailPage = !showSettings && page === 'mail'
    const settingsButton = useRef<HTMLButtonElement>(null)
    const settingsWasOpen = useRef(false)

    useEffect(() => {
        if (!managerRequest || managerRequest.seq === 0) return
        setTab('plugins')
        setSettings(true)
    }, [managerRequest])

    useEffect(() => {
        if (!navigateRequest || navigateRequest.seq === 0) return
        if (isPluginSettingRoute(navigateRequest.route)) {
            openSettings(navigateRequest.route)
            return
        }
        try {
            navigatePlugin(navigateRequest.route, navigateRequest.pluginId)
        } catch {
        }
    }, [navigateRequest])

    useEffect(() => {
        if (!needsLogin && !needsPreferences) return
        const required = needsLogin ? 'account' : 'messages'
        setTab(current => current === 'plugins' || current === 'about' ? current : required)
    }, [needsLogin, needsPreferences, account?.username])

    const wasSettingPreferences = useRef(false)
    useEffect(() => {
        if (wasSettingPreferences.current && !loading && !setup && tab === 'messages') setSettings(false)
        wasSettingPreferences.current = needsPreferences
    }, [loading, setup, needsPreferences, tab])

    useEffect(() => {
        const api = window.notices
        if (!api || account?.status !== 'signed-in') return
        let active = true
        let changed = false
        const unsubscribe = api.onUnreadChanged(state => {
            changed = true
            if (active) setUnreadState(state)
        })
        void api.unreadState().then(result => {
            if (active && !changed && result.ok) setUnreadState(result.data)
        }).catch(() => {
        })
        return () => {
            active = false
            unsubscribe()
        }
    }, [account?.status, account?.username])

    useEffect(() => {
        if (showSettings) document.getElementById(`settings-tab-${tab}`)?.focus()
        else if (settingsWasOpen.current) settingsButton.current?.focus()
        settingsWasOpen.current = showSettings
    }, [showSettings, tab, loading])

    useEffect(() => {
        const unsubscribe = onSidebarItemsChange(setSidebarItems)
        const stop = window.generalSettings?.onSidebarChanged(applySidebarItems)
        void loadSidebarItems()
        return () => {
            unsubscribe()
            stop?.()
        }
    }, [])

    useEffect(() => {
        const available = sidebarItems.filter(item => item.enabled && railMeta(item.id))
        const first = available.at(0)
        if (!first) return
        setPage(current => available.some(item => item.id === current) ? current : first.id)
    }, [runtime, sidebarItems])

    useEffect(() => {
        function onKey(event: globalThis.KeyboardEvent) {
            if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog:modal')) return
            if (onReturnToApplication) onReturnToApplication()
            else if (!needsSetup || pluginPage) setSettings(false)
        }

        window.addEventListener('keydown', onKey)
        return () => {
            window.removeEventListener('keydown', onKey);
        }
    }, [needsSetup, pluginPage, onReturnToApplication])

    function openPage(next: BuiltinPage | `plugin.${string}`, calendarView: CalendarView = 'week') {
        if (next === 'calendar') setCalendarInitialView(calendarView)
        setPage(next)
        if (runtime.pages.has(next)) setSettings(false)
        else if (needsLogin) {
            setTab('account')
            setSettings(true)
        } else if (needsPreferences) setTab('messages')
        else setSettings(false)
    }

    function railMeta(id: SidebarItemKey): RailItem | undefined {
        if (isSidebarItemId(id)) return railItems[id]
        const page = runtime.pages.get(id)
        return page ? {label: page.title, icon: page.icon ?? 'puzzle'} : undefined
    }

    function openSettings(route: PluginSettingRoute) {
        const id = route.slice(9) as BuiltinSetting
        if (loading || tabAllowed(id)) setTab(id)
        else setTab(needsLogin ? 'account' : 'messages')
        setSettings(true)
    }

    function navigatePlugin(route: PluginRoute, pluginId: string) {
        if (route.startsWith('page.')) {
            const id = route.slice(5) as BuiltinPage
            if (pluginBuiltinPages.includes(id)) {
                if (onReturnToApplication) onReturnToApplication(route, pluginId)
                else openPage(id)
                return
            }
        } else if (route.startsWith('settings.')) {
            const id = route.slice(9) as Tab
            if ((id === 'plugins' || pluginBuiltinSettings.includes(id)) && tabAllowed(id)) {
                setTab(id)
                setSettings(true)
                return
            }
        } else if (route.startsWith('plugin.')) {
            const next = `plugin.${pluginId}/${route.slice(7)}` as const
            if (runtime.pages.has(next)) {
                if (onReturnToApplication) onReturnToApplication(next, pluginId)
                else openPage(next)
                return
            }
        }
        throw new Error('当前无法打开该页面。')
    }

    function view(id: PluginView, content: ReactNode, state: PluginViewState = {}) {
        const spec = runtime.views.get(id)
        if (!spec) return content
        return <PluginFrame key={id} runtime={runtime} spec={spec} state={{setup, ...state}}
                            onNavigate={navigatePlugin} onOpenSettings={openSettings} fallback={content}/>
    }

    function tabKey(event: KeyboardEvent<HTMLButtonElement>, id: Tab) {
        const available = tabs.filter(item => tabAllowed(item.id))
        const index = available.findIndex(item => item.id === id)
        const offsets: Record<string, number> = {
            ArrowDown: 1,
            ArrowUp: -1,
            Home: -index,
            End: available.length - 1 - index
        }
        if (!(event.key in offsets)) return
        event.preventDefault()
        const next = available[(index + offsets[event.key] + available.length) % available.length].id
        setTab(next);
        document.getElementById(`settings-tab-${next}`)?.focus()
    }

    return <>{onReturnToApplication ? <>
        <WindowTitlebar/>
        <button type="button" className="secondary-button plugin-return-app"
                onClick={() => {
                    onReturnToApplication()
                }}>返回整窗界面
        </button>
    </> : view('titlebar', <WindowTitlebar/>)}
        <div className="app-shell">
            {!onReturnToApplication && <nav className="app-rail" aria-label="应用导航">
                {sidebarItems.filter(item => item.enabled).map(item => {
                    const config = railMeta(item.id)
                    if (!config) return null
                    const active = !showSettings && page === item.id
                    const unread = item.id === 'notices' && hasUnread
                    return <button type="button" key={item.id}
                                   className={`icon-button rail-button ${active ? 'is-active' : ''}`}
                                   aria-label={unread ? `${config.label}，有未读消息` : config.label}
                                   title={unread ? `${config.label}（有未读消息）` : config.label}
                                   aria-current={active ? 'page' : undefined}
                                   onClick={() => {
                                       openPage(item.id);
                                   }}>
                        {unread
                            ? <span className="rail-notice-icon"><Icon name={config.icon}/>
                                <span className="rail-unread-dot" aria-hidden="true"/></span>
                            : <Icon name={config.icon}/>}
                    </button>
                })}
                <div className="rail-bottom">
                    <SummaryQueuePanel username={account?.username} onOpenNotice={async ref => {
                        const result = await window.notices?.getNotice(ref)
                        if (!result) throw new Error('通知服务不可用。')
                        if (!result.ok) throw new Error(result.error)
                        setNoticeToOpen(result.data)
                        setPage('notices')
                        setSettings(false)
                    }}/>
                    <button type="button" ref={settingsButton}
                            className={`icon-button rail-button ${showSettings ? 'is-active' : ''}`}
                            aria-label="设置" title="设置" aria-current={showSettings ? 'page' : undefined}
                            onClick={() => {
                                setSettings(true);
                            }}><Icon name="settings"/></button>
                </div>
            </nav>}

            <div className="workspace-shell">
                <div className="main-shell">
                    <main className="main-content">
                        <div className="settings-page" hidden={!showSettings}>
                            <div className="settings-layout">
                                <div className="settings-tabs" role="tablist" aria-label="设置分类"
                                     aria-orientation="vertical">
                                    {tabs.map(item => <button type="button" key={item.id}
                                                              id={`settings-tab-${item.id}`}
                                                              role="tab" aria-selected={tab === item.id}
                                                              aria-controls={`settings-panel-${item.id}`}
                                                              tabIndex={tab === item.id ? 0 : -1}
                                                              disabled={!tabAllowed(item.id)}
                                                              onKeyDown={event => {
                                                                  tabKey(event, item.id);
                                                              }}
                                                              onClick={() => {
                                                                  setTab(item.id);
                                                              }}
                                                              className={`settings-tab ${tab === item.id ? 'is-active' : ''}`}>
                                        <Icon name={item.icon}/>
                                        <span>{item.id === 'plugins' ? '插件' : builtinSettingLabels[item.id]}</span>
                                    </button>)}
                                </div>
                                <section className="settings-panel" role="tabpanel" id={`settings-panel-${tab}`}
                                         aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
                                    {showSettings && (tab === 'plugins'
                                        ? <PluginPanel startupError={pluginStartupError} initialTab={pluginTab}
                                                       managerSequence={managerRequest?.seq}
                                                       hostManager={!!onReturnToApplication || !!pluginStartupError}/>
                                        : loading && !tabAllowed(tab)
                                            ? <p role="status">正在读取设置…</p>
                                            : <SettingsView key={tab} id={tab} runtime={runtime} session={session}
                                                            onNavigate={navigatePlugin}
                                                            onOpenSettings={openSettings}/>)}
                                </section>
                            </div>
                        </div>
                        {!showSettings && page === 'daily' && canShowPage && view('page.daily',
                            <DailyReportPage key={account?.username}
                                             onMail={item => {
                                                 setMailToOpen(item);
                                                 openPage('mail')
                                             }}/>)}
                        {showDashboardPage && canShowPage && view('page.dashboard',
                            <DashboardPage key={`${account?.username}-${preferences?.educationLevel}`}
                                           onNavigate={openPage}
                                           onOpenNotice={notice => {
                                               setNoticeToOpen(notice);
                                               openPage('notices')
                                           }}
                                           onOpenMail={item => {
                                               setMailToOpen(item);
                                               openPage('mail')
                                           }}/>)}
                        {showNoticesPage && canShowPage && view('page.notices',
                            <NoticesPage key={account?.username} noticeToOpen={noticeToOpen}
                                         onNoticeOpened={() => {
                                             setNoticeToOpen(null);
                                         }}
                                         onLogin={() => {
                                             setTab('account');
                                             setSettings(true)
                                         }}/>, {notice: noticeToOpen})}
                        {showChatPage && canShowPage && view('page.chat',
                            <ChatPage key={account?.username} username={account?.username ?? ''}
                                      onOpenNotice={notice => {
                                          setNoticeToOpen(notice);
                                          openPage('notices')
                                      }}
                                      onSettings={() => {
                                          setTab('llm');
                                          setSettings(true)
                                      }}/>)}
                        {showCalendarPage && canShowPage && view('page.calendar',
                            <CalendarPage key={`${account?.username}-${preferences?.educationLevel}`}
                                          initialView={calendarInitialView}/>, {calendarView: calendarInitialView})}
                        {showTodosPage && canShowPage && view('page.todos', <TodosPage key={account?.username}/>)}
                        {showMailPage && canShowPage && view('page.mail',
                            <MailboxPage key={account?.username} initialMail={mailToOpen}
                                         onInitialMailOpened={() => {
                                             setMailToOpen(null);
                                         }}
                                         onSettings={() => {
                                             setTab('mail');
                                             setSettings(true)
                                         }}/>, {mail: mailToOpen})}
                        {!showSettings && pluginPage && <PluginFrame key={page} runtime={runtime} spec={pluginPage}
                                                                     onNavigate={navigatePlugin}
                                                                     onOpenSettings={openSettings}
                                                                     state={{setup}}/>}
                    </main>
                </div>
            </div>
        </div>
    </>
}
