import {WindowTitlebar} from './WindowTitlebar'
import {navigate} from './motion'
import {type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState} from 'react'
import {Icon} from './Icon'
import {CampusIcon} from './CampusIcon'
import {useToolSummaries} from './use-tool-summaries'
import {readTheme} from './theme'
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
    embeddedPage?: BuiltinPage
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
                                 runtime, session, embeddedPage, openPlugins = false, pluginTab = 'local', managerRequest,
                                 navigateRequest, pluginStartupError, onReturnToApplication
                             }: AppProps & { session: AppSetup }) {
    const [settings, setSettings] = useState(openPlugins || isPluginSettingRoute(navigateRequest?.route))
    const [settingsDetail, setSettingsDetail] = useState(settings)
    const [page, setPage] = useState<BuiltinPage | `plugin.${string}`>(embeddedPage ?? 'dashboard')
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
    const more = useRef<HTMLDialogElement>(null)
    const [compact, setCompact] = useState(() => {
        try {
            return localStorage.getItem('fdunav.sidebar.compact') === 'true'
        } catch {
            return false
        }
    })
    function toggleSidebar() {
        setCompact(!compact)
        try {
            localStorage.setItem('fdunav.sidebar.compact', String(!compact))
        } catch {
            return
        }
    }
    const [toolsOpen, setToolsOpen] = useState(false)
    const summaries = useToolSummaries(toolsOpen, canShowPage ? account?.username : null)
    const moreButton = useRef<HTMLButtonElement>(null)
    const settingsWasOpen = useRef(false)
    const main = useRef<HTMLElement>(null)
    useEffect(() => {
        main.current?.scrollTo(0, 0)
    }, [showSettings, page])
    useEffect(() => {
        if (showSettings) main.current?.querySelector('.settings-panel')?.scrollTo(0, 0)
    }, [showSettings, tab])

    useEffect(() => {
        if (!managerRequest || managerRequest.seq === 0) return
        setTab('plugins')
        setSettings(true)
        setSettingsDetail(true)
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
        setSettingsDetail(true)
    }, [needsLogin, needsPreferences, account?.username])

    const wasSettingPreferences = useRef(false)
    useEffect(() => {
        if (wasSettingPreferences.current && !loading && !setup && tab === 'messages') setSettings(false)
        wasSettingPreferences.current = needsPreferences
    }, [loading, setup, needsPreferences, tab])

    useEffect(() => {
        const api = window.fdunav?.host.notices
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
        if (showSettings && (!settingsDetail || window.matchMedia('(min-width: 840px)').matches)) {
            document.getElementById(`settings-tab-${tab}`)?.focus()
        } else if (!showSettings && settingsWasOpen.current) moreButton.current?.focus()
        settingsWasOpen.current = showSettings
    }, [showSettings, tab, settingsDetail, loading])

    useEffect(() => {
        const unsubscribe = onSidebarItemsChange(setSidebarItems)
        const stop = window.fdunav?.host.generalSettings?.onSidebarChanged(applySidebarItems)
        void loadSidebarItems()
        return () => {
            unsubscribe()
            stop?.()
        }
    }, [])

    useEffect(() => {
        if (embeddedPage) return
        const available = sidebarItems.filter(item => item.enabled && railMeta(item.id))
        const first = available.at(0)
        if (!first) return
        setPage(current => available.some(item => item.id === current) ? current : first.id)
    }, [runtime, sidebarItems, embeddedPage])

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

    function openPage(next: BuiltinPage | `plugin.${string}`, calendarView?: CalendarView) {
        if (next === 'calendar') {
            setCalendarInitialView(calendarView ?? 'week')
        }
        setPage(next)
        if (runtime.pages.has(next)) setSettings(false)
        else if (needsLogin) {
            setTab('account')
            setSettings(true)
            setSettingsDetail(true)
        } else if (needsPreferences) {
            setTab('messages')
            setSettingsDetail(true)
        } else setSettings(false)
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
        setSettingsDetail(true)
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
                setSettingsDetail(true)
                return
            }
        } else if (route.startsWith('plugin.')) {
            const next = runtime.resolve(route)
            if (runtime.pages.has(next)) {
                if (onReturnToApplication) onReturnToApplication(route, pluginId)
                else openPage(next)
                return
            }
        }
        throw new Error('当前无法打开该页面。')
    }

    function view(id: PluginView, content: ReactNode, state: PluginViewState = {}) {
        const spec = embeddedPage ? undefined : runtime.views.get(id)
        if (!spec) return content
        return <PluginFrame key={id + account?.username} runtime={runtime} spec={spec} state={{setup, ...state}}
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
        setTab(next)
        document.getElementById(`settings-tab-${next}`)?.focus()
    }

    async function closeTools() {
        const sheet = more.current
        if (!sheet?.open || sheet.dataset.closing) return
        sheet.dataset.closing = 'true'
        const exit = sheet.getAnimations?.({subtree: true}).find(animation =>
            'animationName' in animation && animation.animationName === 'hide-tools')
        if (exit) await exit.finished.catch(() => {})
        sheet.close()
        delete sheet.dataset.closing
    }

    function chooseTool(action: () => void) {
        if (!more.current?.open) return navigate(action)
        if (!more.current.dataset.closing) void closeTools().then(() => navigate(action))
    }

    const available = sidebarItems.filter(item => item.enabled && railMeta(item.id))
    const moreActive = showSettings || available.slice(4).some(item => item.id === page)
    function railLink(item: typeof available[number], index: number, desktop = false) {
        const config = railMeta(item.id)
        if (!config) return null
        const active = !showSettings && page === item.id
        const summary = !desktop && index >= 4 && isSidebarItemId(item.id) ? summaries[item.id] : undefined
        const unread = item.id === 'notices' && hasUnread
        return <button type="button" key={item.id}
                       className={`icon-button rail-button ${active ? 'is-active' : ''}`}
                       aria-label={[config.label, unread && '有未读消息', summary].filter(Boolean).join('，')}
                       title={unread ? `${config.label}（有未读消息）` : config.label}
                       aria-current={active ? 'page' : undefined}
                       onClick={() => chooseTool(() => {
                           openPage(item.id);
                       })}>
            <span className="rail-notice-icon">
                {desktop ? <Icon name={config.icon}/> : <CampusIcon name={config.icon}/>}
                {unread && <span className="rail-unread-dot" aria-hidden="true"/>}
            </span>
            <span className="dock-label">{item.id === 'dashboard' ? '首页' : config.label}</span>
            {!desktop && index >= 4 && <span className="tool-value">{summary}<Icon name="chevron"/></span>}
        </button>
    }
    const links = available.map((item, index) => railLink(item, index))
    const shortcuts = [
        {id: 'general', icon: 'moon', label: '外观与导航', detail: {auto: '跟随系统', light: '浅色', dark: '深色'}[readTheme()]},
        {id: 'notifications', icon: 'notices', label: '通知与提醒', detail: ''},
        {id: 'account', icon: 'user', label: '账号管理', detail: account?.status === 'signed-in' ? '已登录' : '未登录'}
    ] as const
    const tools = <div className="rail-bottom">
        <SummaryQueuePanel username={account?.username} onOpenNotice={async ref => {
            const result = await window.fdunav?.host.notices?.getNotice(ref)
            if (!result) throw new Error('通知服务不可用。')
            if (!result.ok) throw new Error(result.error)
            chooseTool(() => {
                setNoticeToOpen(result.data)
                setPage('notices')
                setSettings(false)
            })
        }}/>
    </div>
    const settingsButton = <button type="button"
                className={`icon-button rail-button ${showSettings ? 'is-active' : ''}`}
                aria-label="设置" title="设置" aria-current={showSettings ? 'page' : undefined}
                onClick={() => chooseTool(() => {
                    if (showSettings && settingsDetail && !needsSetup) setSettingsDetail(false)
                    else {
                        setSettings(true)
                        if (!needsSetup) setSettingsDetail(false)
                    }
                })}><Icon name="settings"/><span>全部设置</span><span className="tool-value"><Icon name="chevron"/></span></button>

    const content = <>
        {!showSettings && page === 'daily' && canShowPage && view('page.daily',
            <DailyReportPage key={account?.username}
                             onMail={item => navigate(() => {
                                 setMailToOpen(item);
                                 openPage('mail')
                             })}/>)}
        {showDashboardPage && canShowPage && view('page.dashboard',
            <DashboardPage campus={preferences?.campus} key={`${account?.username}-${preferences?.educationLevel}`}
                           onNavigate={(next, view) => navigate(() => openPage(next, view))}
                           onOpenNotice={notice => navigate(() => {
                               setNoticeToOpen(notice);
                               openPage('notices')
                           })}
                           onOpenMail={item => navigate(() => {
                               setMailToOpen(item);
                               openPage('mail')
                           })}/>)}
        {showNoticesPage && canShowPage && view('page.notices',
            <NoticesPage key={account?.username} noticeToOpen={noticeToOpen}
                         onNoticeOpened={() => {
                             setNoticeToOpen(null);
                         }}
                         onLogin={() => navigate(() => {
                             setTab('account');
                             setSettings(true);
                             setSettingsDetail(true);
                         })}/>, {notice: noticeToOpen})}
        {showChatPage && canShowPage && view('page.chat',
            <ChatPage key={account?.username} username={account?.username ?? ''}
                      onOpenNotice={notice => navigate(() => {
                          setNoticeToOpen(notice);
                          openPage('notices')
                      })}
                      onSettings={() => navigate(() => {
                          setTab('llm');
                          setSettings(true);
                          setSettingsDetail(true);
                      })}/>)}
        {showCalendarPage && canShowPage && view('page.calendar',
            <CalendarPage key={`${account?.username}-${preferences?.educationLevel}`}
                          initialView={calendarInitialView}/>, {calendarView: calendarInitialView})}
        {showTodosPage && canShowPage && view('page.todos', <TodosPage key={account?.username}/>)}
        {showMailPage && canShowPage && view('page.mail',
            <MailboxPage key={account?.username} initialMail={mailToOpen}
                         onInitialMailOpened={() => {
                             setMailToOpen(null);
                         }}
                         onSettings={() => navigate(() => {
                             setTab('mail');
                             setSettings(true);
                             setSettingsDetail(true);
                         })}/>, {mail: mailToOpen})}
        {!showSettings && pluginPage && <PluginFrame key={page + account?.username} runtime={runtime} spec={pluginPage}
                                                     onNavigate={navigatePlugin}
                                                     onOpenSettings={openSettings}
                                                     state={{setup}}/>}
    </>
    if (embeddedPage) return <main className="main-content">
        {showSettings ? tab === 'plugins' ? <PluginPanel/> :
            <SettingsView key={tab} id={tab} session={session} runtime={runtime}
                          onNavigate={navigatePlugin} onOpenSettings={openSettings}/> : content}
    </main>

    return <>{onReturnToApplication ? <>
        <WindowTitlebar/>
        <button type="button" className="secondary-button plugin-return-app"
                onClick={() => {
                    onReturnToApplication()
                }}>返回整窗界面
        </button>
    </> : view('titlebar', <WindowTitlebar compact={compact} onToggle={toggleSidebar}/>)}
        <div className="app-shell" data-compact={compact || undefined}>
            {!onReturnToApplication && <nav className="app-rail" aria-label="应用导航">
                <div className="campus-tabs">{links.slice(0, 4)}</div>
                <div className="desktop-links">
                    <div className="desktop-pages">
                        {available.map((item, index) => railLink(item, index, true))}
                    </div>
                </div>
                <button type="button" className={moreActive ? 'icon-button rail-button is-active' : 'icon-button rail-button'}
                        ref={moreButton} aria-expanded={toolsOpen} aria-label="更多功能" title="工具箱" aria-haspopup="dialog" onClick={() => {
                            setToolsOpen(true)
                            more.current?.showModal()
                            more.current?.scrollTo(0, 0)
                            more.current?.querySelector('.more-content')?.scrollTo(0, 0)
                        }}>
                    <span className="rail-notice-icon"><CampusIcon name="more"/>
                        {hasUnread && available.slice(4).some(item => item.id === 'notices') &&
                            <span className="rail-unread-dot" aria-label="有未读通知"/>}
                    </span>
                    <span className="dock-label">工具箱</span>
                </button>
                <div className="desktop-links desktop-tools">
                    <button type="button" className={showSettings && tab !== 'account' ? 'rail-button is-active' : 'rail-button'}
                            aria-label="设置" title="设置" onClick={() => navigate(() => openSettings('settings.general'))}>
                        <Icon name="settings"/><span>设置</span>
                    </button>
                    <button type="button" className={showSettings && tab === 'account' ? 'rail-button is-active' : 'rail-button'}
                            aria-label="账号管理" title="账号管理" onClick={() => navigate(() => openSettings('settings.account'))}>
                        <Icon name="user"/><span className="rail-account">{preferences?.campus || '账号管理'}
                            <small>{account?.status === 'signed-in' ? '已登录' : '未登录'}</small></span>
                    </button>
                </div>
                <dialog className="more-sheet" ref={more} aria-label="更多功能" onClose={() => setToolsOpen(false)} onCancel={event => {
                    event.preventDefault()
                    void closeTools()
                }} onClick={event => {
                    if (event.target === more.current || (event.target instanceof HTMLElement &&
                        event.target.classList.contains('tool-footer'))) void closeTools()
                }}>
                    <div className="more-content">
                        <header className="tool-banner">
                            <div>
                                <strong>工具箱</strong>
                                <span>{preferences?.campus || 'FduNav'} · {new Date().toLocaleDateString('zh-CN', {
                                    month: 'long', day: 'numeric'
                                })}</span>
                            </div>
                            <button type="button" className="icon-button" aria-label="关闭" onClick={() => void closeTools()}>
                                <Icon name="close"/>
                            </button>
                        </header>
                        <div className="more-links">
                            {links.length > 0 && <section className="tool-shortcuts">{links.slice(0, 4)}</section>}
                            {links.length > 4 && <div className="tool-section tool-services">
                                <h2>校园服务</h2>
                                <section>{links.slice(4)}</section>
                            </div>}
                            <div className="tool-section tool-settings">
                                <h2>常用设置</h2>
                                <section>
                                    {shortcuts.filter(item => tabAllowed(item.id)).map(item =>
                                        <button key={item.id} type="button" className="rail-button tool-preference"
                                                onClick={() => chooseTool(() => {
                                                    openSettings(`settings.${item.id}`)
                                                })}>
                                            <Icon name={item.icon}/><span>{item.label}</span>
                                            <span className="tool-value">{item.detail}<Icon name="chevron"/></span>
                                        </button>)}
                                    {tools}
                                    <div className="wide-settings">{settingsButton}</div>
                                </section>
                            </div>
                        </div>
                    </div>
                    <footer className="tool-footer">
                        {settingsButton}
                        <button type="button" className="tool-dismiss" aria-label="关闭" onClick={() => void closeTools()}>
                            <CampusIcon name="more"/>
                            <span aria-hidden="true"/>
                        </button>
                    </footer>
                </dialog>
            </nav>}

            <div className="workspace-shell">
                <div className="main-shell">
                    <main ref={main} className="main-content">
                        <div className={`settings-page${settingsDetail ? ' is-detail' : ''}`} hidden={!showSettings}>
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
                                                              onClick={() => navigate(() => {
                                                                  setTab(item.id);
                                                                  setSettingsDetail(true);
                                                              })}
                                                              className={`settings-tab ${tab === item.id ? 'is-active' : ''}`}>
                                        <Icon name={item.icon}/>
                                        <span>{item.id === 'plugins' ? '插件' : builtinSettingLabels[item.id]}</span>
                                        <Icon name="chevron" className="settings-tab-chevron"/></button>)}
                                </div>
                                <section className="settings-panel" role="tabpanel" id={`settings-panel-${tab}`}
                                         aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
                                    <header className="settings-mobile-bar">
                                        <button type="button" className="icon-button settings-back-button"
                                                aria-label="设置" onClick={() => navigate(() => {
                                            setSettingsDetail(false);
                                        })}><Icon name="arrow"/></button>
                                        <strong
                                            className="settings-mobile-title">{tab === 'plugins' ? '插件' : builtinSettingLabels[tab]}</strong>
                                    </header>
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
                        {content}
                    </main>
                </div>
            </div>
        </div>
    </>
}
