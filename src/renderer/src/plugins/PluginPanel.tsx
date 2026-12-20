import {accessLabels} from '../../../shared/plugin-access'
import {type FormEvent, useEffect, useMemo, useRef, useState} from 'react'
import type {Result} from '../../../shared/accounts'
import {
    type InstalledPlugin,
    type MarketState,
    type PluginDownloadProgress,
    pluginPermissions,
    type PluginState,
    type PluginUpdateInfo,
    type PluginView
} from '../../../shared/plugins'
import {ConfirmDialog} from '../ConfirmDialog'
import {Icon} from '../Icon'
import {GithubProxyDialog} from './GithubProxyDialog'
import {emptyPluginState} from './runtime'
import {PluginDocsButton} from './PluginReadme'
import '../styles/plugins.css'

type Confirmation = { action: 'enable' | 'remove'; plugin: InstalledPlugin }
    | { action: 'discard'; name: string; key: string }
type Filter = 'all' | 'enabled' | 'disabled'
type PanelTab = 'local' | 'market'

const filters: { id: Filter; label: string }[] = [
    {id: 'all', label: '全部'},
    {id: 'enabled', label: '已启用'},
    {id: 'disabled', label: '已禁用'}
]

const viewLabels: Record<PluginView, string> = {
    app: '整窗界面',
    titlebar: '标题栏',
    'page.daily': '日报',
    'settings.daily': '日报设置',
    'page.dashboard': '仪表盘',
    'page.notices': '通知',
    'page.chat': '聊天',
    'page.mail': '邮箱',
    'page.calendar': '日历',
    'page.todos': '待办',
    'settings.general': '通用设置',
    'settings.notifications': '通知设置',
    'settings.account': '账号设置',
    'settings.messages': '消息偏好',
    'settings.sources': '消息来源',
    'settings.llm': 'LLM 设置',
    'settings.research': '旦挞设置',
    'settings.mail': '邮箱设置',
    'settings.about': '关于'
}

type PluginTag = { label: string; value?: string }

function pluginTags(plugin: InstalledPlugin) {
    const {manifest} = plugin
    const tags: PluginTag[] = []
    if (manifest.views?.app) tags.push({label: '整窗界面'})
    for (const view of Object.keys(manifest.views ?? {})) {
        if (view !== 'app') tags.push({label: '替换', value: viewLabels[view as PluginView]})
    }
    for (const page of manifest.pages ?? []) tags.push({label: '页面', value: page.title})
    for (const widget of manifest.widgets ?? []) tags.push({label: '桌面组件', value: widget.title})
    for (const override of manifest.operations?.overrides ?? []) tags.push({label: '覆盖', value: override})
    for (const command of manifest.operations?.commands ?? []) tags.push({label: '命令', value: command})
    return tags
}

function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`
    const units = ['KB', 'MB', 'GB']
    let value = bytes / 1024
    let index = 0
    while (value >= 1024 && index < units.length - 1) {
        value /= 1024
        index++
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units.at(index) ?? 'GB'}`
}

function StarCount({repo}: { repo: string }) {
    const api = window.plugins
    const [stars, setStars] = useState<number | null | undefined>(undefined)

    useEffect(() => {
        let active = true
        if (!api?.stars) {
            setStars(null)
            return
        }
        void api.stars(repo).then(result => {
            if (active) setStars(result.ok ? result.data : null)
        }).catch(() => {
            if (active) setStars(null)
        })
        return () => {
            active = false
        }
    }, [api, repo])

    if (stars === null) return null
    return <span className="plugin-stars"
                 title={stars === undefined ? '正在加载 GitHub Star 数' : `GitHub Star：${stars}`}>
        <Icon name="star"/>
        <span>{stars === undefined ? '…' : stars.toLocaleString('zh-CN')}</span>
    </span>
}

let pendingDownload: { result: Promise<Result<PluginState>>; progress?: PluginDownloadProgress } | undefined

function trackDownload(result: Promise<Result<PluginState>>) {
    pendingDownload = {result}
    return result.finally(() => {
        if (pendingDownload?.result === result) pendingDownload = undefined
    })
}

function DownloadStatus({progress}: { progress: PluginDownloadProgress }) {
    const percent = progress.total !== null && progress.total > 0
        ? Math.min(100, Math.floor(progress.received / progress.total * 100))
        : null
    const size = progress.total !== null && progress.total > 0
        ? `${formatBytes(progress.received)} / ${formatBytes(progress.total)}`
        : formatBytes(progress.received)
    const sourceLabel = progress.source === 'market' ? '正在从插件市场下载' : '正在从 URL 下载'
    const label = progress.status === 'preparing' ? '正在准备下载' : progress.status === 'installing' ? '正在安装插件' :
        progress.attempt > 1 ? `正在重试（${progress.attempt}/${progress.attempts}）` : sourceLabel
    return <div className="plugins-download" role="status">
        <div className="plugins-download-head">
            <span>{label} {progress.pluginId}</span>
            <span>{percent === null ? size : `${percent}% ${size}`}</span>
        </div>
        <progress aria-label="插件下载进度" max={progress.total ?? undefined}
                  value={progress.total ? Math.min(progress.received, progress.total) : undefined}/>
    </div>
}

function marketAction(info: PluginUpdateInfo | undefined, installed: InstalledPlugin | undefined) {
    if (info?.status === 'available') return '更新'
    if (info?.status === 'ahead') return '本地版本较新'
    return installed ? '重新安装' : '安装'
}

export function PluginPanel({startupError, initialTab = 'local', managerSequence, hostManager = false}: {
    startupError?: string; initialTab?: PanelTab; managerSequence?: number; hostManager?: boolean
}) {
    const api = window.plugins
    const [state, setState] = useState(emptyPluginState)
    const [loading, setLoading] = useState(!!api)
    const [installedReady, setInstalledReady] = useState(!api)
    const mounted = useRef(false)
    const [working, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState<Filter>('all')
    const [tab, setTab] = useState<PanelTab>(initialTab)
    const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
    const [installer, setInstaller] = useState<'menu' | 'url' | null>(null)
    const [url, setUrl] = useState('')
    const [showProxy, setShowProxy] = useState(false)
    const marketRequest = useRef<Promise<Result<MarketState>> | null>(null)
    const [market, setMarket] = useState<MarketState | null>(null)
    const [marketError, setMarketError] = useState('')
    const [marketLoading, setMarketLoading] = useState(!!api)
    const [download, setDownload] = useState<PluginDownloadProgress | undefined>(pendingDownload?.progress)
    const [restoring, setRestoring] = useState(!!pendingDownload)
    const downloading = !!download && !download.expiresAt
    const busy = working || restoring || downloading
    const [helperIds, setHelperIds] = useState<string[]>([])

    useEffect(() => {
        const bridge = window.pluginNativeHelper
        if (!bridge || tab !== 'local') return
        let active = true
        const refresh = () => {
            void bridge.list?.().then(result => {
                if (!active) return
                if (result.ok) setHelperIds(result.data)
                else setError(result.error)
            }).catch(() => {
                if (active) setError('无法读取本机助手绑定。')
            })
        }
        refresh()
        window.addEventListener('focus', refresh)
        return () => {
            active = false
            window.removeEventListener('focus', refresh)
        }
    }, [tab, state.installed, managerSequence])

    function openWidget(pluginId: string, widgetId: string) {
        const bridge = window.pluginWidgets
        if (!bridge) {
            setError('无法打开桌面组件。')
            return
        }
        void bridge.invoke(pluginId, 'open', {id: widgetId}).then(result => {
            if (!result.ok) setError(result.error)
        }).catch(() => {
            setError('无法打开桌面组件。')
        })
    }

    useEffect(() => {
        setTab(initialTab)
    }, [initialTab, managerSequence])

    useEffect(() => {
        if (!download?.expiresAt) return
        const timer = setTimeout(() => {
            setDownload(value => value === download ? undefined : value)
        }, Math.max(0, download.expiresAt - Date.now()))
        return () => {
            clearTimeout(timer)
        }
    }, [download])

    useEffect(() => {
        if (!installer) return
        const close = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            if (!busy) setInstaller(null)
        }
        const outside = (event: MouseEvent) => {
            if (installer !== 'menu') return
            if (!(event.target instanceof Element) || !event.target.closest('.plugins-install')) setInstaller(null)
        }
        document.addEventListener('keydown', close)
        document.addEventListener('mousedown', outside)
        return () => {
            document.removeEventListener('keydown', close)
            document.removeEventListener('mousedown', outside)
        }
    }, [busy, installer])

    useEffect(() => {
        if (!api) return
        mounted.current = true
        let active = true
        let request = 0
        let revision = pendingDownload?.progress?.revision ?? 0
        const receive = (value: PluginDownloadProgress) => {
            if (!active || (value.revision !== undefined ? value.revision <= revision : !pendingDownload)) return
            revision = value.revision ?? revision
            if (pendingDownload) pendingDownload.progress = value
            setDownload(value.expiresAt && value.expiresAt <= Date.now() ? undefined : value)
        }
        const sync = () => {
            const current = ++request
            const before = revision
            void api.get().then(result => {
                if (!active || current !== request) return
                if (result.ok) {
                    setState(result.data)
                    setInstalledReady(true)
                    if (result.data.download) receive(result.data.download)
                    else if (before === revision && !pendingDownload) setDownload(undefined)
                } else {
                    setInstalledReady(false)
                    setError(result.error)
                }
            }).catch(() => {
                if (active && current === request) {
                    setInstalledReady(false)
                    setError('无法读取已安装的插件。')
                }
            }).finally(() => {
                if (active && current === request) setLoading(false)
            })
        }
        const resume = () => {
            if (!document.hidden) sync()
        }
        const unsubscribe = api.onDownloadProgress(value => {
            receive(value)
            if (active && value.status === 'completed' && !pendingDownload) sync()
        })
        const settled = () => {
            if (!active) return
            setRestoring(false)
            setDownload(value => value?.revision === undefined ? undefined : value)
            sync()
        }
        if (pendingDownload) void pendingDownload.result.then(settled, settled)
        else setRestoring(false)
        document.addEventListener('visibilitychange', resume)
        sync()
        return () => {
            active = false
            mounted.current = false
            unsubscribe()
            document.removeEventListener('visibilitychange', resume)
        }
    }, [api])

    async function run<T>(action: () => Promise<Result<T>>, onSuccess: (value: T) => void | Promise<void>) {
        if (busy) return
        setBusy(true)
        setError('')
        setDownload(undefined)
        try {
            const result = await action()
            setConfirmation(null)
            if (!result.ok) setError(result.error)
            else await onSuccess(result.data)
        } catch (cause) {
            setConfirmation(null)
            setError(cause instanceof Error ? cause.message : '插件操作失败，请重试。')
        } finally {
            setBusy(false)
            setDownload(value => value?.revision === undefined ? undefined : value)
        }
    }

    async function reloadManager(nextTab: PanelTab = 'local') {
        const result = await api?.openManager({tab: nextTab, reload: true, host: hostManager})
        if (!result?.ok) throw new Error(result ? result.error : '插件管理窗口不可用。')
    }

    async function refresh() {
        if (!api || busy) return
        setBusy(true)
        setError('')
        try {
            const result = await api.reload()
            if (!result.ok) {
                setInstalledReady(false)
                setError(result.error)
                return
            }
            setState(result.data)
            setInstalledReady(true)
            await reloadManager(tab)
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : '无法读取已安装的插件。')
        } finally {
            setBusy(false)
        }
    }

    function showUpdatedState(value: PluginState, nextTab: PanelTab = 'local') {
        const id = value.download?.pluginId
        if (!mounted.current && id && ![...state.installed, ...value.installed].some(item => item.manifest.id === id && item.enabled)) return
        setState(value)
        setInstalledReady(true)
        return reloadManager(nextTab)
    }

    type PluginApi = NonNullable<typeof window.plugins>

    function update(action: (api: PluginApi) => Promise<Result<PluginState>>) {
        if (api) void run(() => action(api), value => showUpdatedState(value))
    }

    const updateApi = window.pluginUpdates
    const [updates, setUpdates] = useState<PluginUpdateInfo[]>([])
    const [pendingUpdate, setPendingUpdate] = useState<PluginUpdateInfo | null>(null)
    const [checking, setChecking] = useState(false)

    async function openPluginLink(url: string) {
        if (!api) return
        try {
            const result = await api.openLink(url)
            if (!result.ok) setError(result.error)
        } catch {
            setError('无法打开插件链接。')
        }
    }

    function pluginVersion(version: string, info?: PluginUpdateInfo) {
        const releaseUrl = info?.status === 'available' ? info.releaseUrl : undefined
        return <p className="plugin-card-detail plugin-card-version">
            <span>版本</span>v{version}
            {releaseUrl && <button type="button" className="update-pill" aria-label={`打开 ${info?.id} 的最新发布页`}
                                   onClick={() => void openPluginLink(releaseUrl)}>New</button>}
        </p>
    }

    function checkUpdates() {
        if (!updateApi) return
        setChecking(true)
        setUpdates([])
        void run(() => updateApi.checkUpdates(true), results => {
            setUpdates(results)
        }).finally(() => {
            setChecking(false)
        })
    }

    function confirmUpdate() {
        if (!updateApi || !pendingUpdate?.latestVersion) return
        const {id} = pendingUpdate
        const version = pendingUpdate.latestVersion
        setPendingUpdate(null)
        void run(() => trackDownload(updateApi.updatePlugin(id, version)), value => {
            setUpdates(previous => previous.filter(item => item.id !== id))
            return showUpdatedState(value, tab)
        })
    }

    const blocked = !api || loading || busy

    async function loadMarket(force = false) {
        if (!api) {
            setMarketLoading(false)
            return
        }
        const request = api.market(force)
        marketRequest.current = request
        setMarketLoading(true)
        setMarketError('')
        try {
            const result = await request
            if (marketRequest.current !== request) return
            if (result.ok) setMarket(result.data)
            else setMarketError(result.error)
        } catch {
            if (marketRequest.current === request) setMarketError('无法读取插件市场，请检查网络。')
        } finally {
            if (marketRequest.current === request) {
                marketRequest.current = null
                setMarketLoading(false)
            }
        }
    }

    useEffect(() => {
        if (tab !== 'market' || market || marketRequest.current) return
        void loadMarket(true)
    }, [tab])

    function closeProxy(changed = false) {
        setShowProxy(false)
        if (!changed) return
        marketRequest.current = null
        setMarket(null)
        setMarketError('')
        setUpdates([])
        if (tab === 'market') void loadMarket(true)
    }

    function installMarket(id: string) {
        if (!api) return
        void run(() => trackDownload(api.installFromMarket(id)), value => {
            const hasReadme = value.installed.some(plugin => plugin.manifest.id === id && plugin.hasReadme)
            return showUpdatedState(value, hasReadme ? 'market' : 'local')
        })
    }

    function cancelDownload() {
        if (!api) return
        void api.cancelInstall().then(result => {
            if (!result.ok) setError(result.error)
        }).catch(() => {
            setError('取消下载失败。')
        })
    }

    function cancelUrlInstall() {
        if (working && download?.source !== 'market') cancelDownload()
        setInstaller(null)
    }

    function install(action: (api: PluginApi) => Promise<Result<PluginState | null>>) {
        if (!api) return
        setInstaller(null)
        void run(() => action(api), value => {
            if (value) return showUpdatedState(value)
        })
    }

    function submitUrl(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const source = url.trim()
        if (!api || !source || busy) return
        void run(() => trackDownload(api.installFromUrl(source)), value => {
            setUrl('')
            setInstaller(null)
            return showUpdatedState(value)
        })
    }

    const search = query.trim().toLocaleLowerCase()
    const counts = {
        all: state.installed.length,
        enabled: state.installed.filter(plugin => plugin.enabled).length,
        disabled: state.installed.filter(plugin => !plugin.enabled).length
    }
    const visible = useMemo(() => state.installed.filter(plugin => {
        if (filter === 'enabled' && !plugin.enabled) return false
        if (filter === 'disabled' && plugin.enabled) return false
        if (!search) return true
        const {manifest} = plugin
        return `${manifest.name} ${manifest.id} ${manifest.description ?? ''}`.toLocaleLowerCase().includes(search)
    }), [filter, search, state.installed])
    const marketEntries = useMemo(() => market?.entries ?? (marketError ? state.installed.flatMap(plugin =>
        plugin.readmeMarket ? [plugin.readmeMarket] : []) : []), [market, marketError, state.installed])
    const visibleMarket = useMemo(() => marketEntries.filter(item => !search ||
        `${item.name} ${item.id} ${item.description} ${item.author}`.toLocaleLowerCase().includes(search)
    ), [marketEntries, search])

    return <div className="plugins-panel" aria-busy={loading || busy}>
        <header className="plugins-header">
            <div className="plugins-heading">
                <h2 className="settings-panel-title">插件</h2>
                <div className="plugins-tabs" role="group" aria-label="插件视图">
                    <button type="button" className="plugins-tab" aria-pressed={tab === 'local'}
                            onClick={() => {
                                setTab('local');
                            }}>插件管理
                    </button>
                    <button type="button" className="plugins-tab" aria-pressed={tab === 'market'}
                            onClick={() => {
                                setTab('market');
                            }}>插件市场
                    </button>
                </div>
            </div>
            <div className="plugins-header-actions">
                <button type="button" className="secondary-button"
                        disabled={blocked || !updateApi || !installedReady || !state.installed.length}
                        onClick={checkUpdates}>{checking ? '检查中…' : '检查更新'}</button>
                <button type="button" className="secondary-button" disabled={blocked || !updateApi}
                        aria-haspopup="dialog" onClick={() => setShowProxy(true)}>
                    <Icon name="settings"/>Github 代理
                </button>
                <button type="button" className="secondary-button" disabled={blocked}
                        onClick={() => void refresh()}><Icon
                    name="refresh"/>{working && !downloading && !loading && !checking ? '刷新中…' : '刷新'}
                </button>
                <div className="plugins-install">
                    <button type="button" className="primary-button" disabled={blocked}
                            aria-haspopup="menu" aria-expanded={installer === 'menu'}
                            onClick={() => {
                                setError('')
                                setInstaller(value => value === 'menu' ? null : 'menu')
                            }}>
                        <Icon name="plus"/>安装插件
                    </button>
                    {installer === 'menu' && <div className="plugins-install-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => {
                            install(api => api.installFromArchive());
                        }}>
                            从压缩包安装
                        </button>
                        <button type="button" role="menuitem"
                                onClick={() => {
                                    install(api => api.installFromDirectory());
                                }}>从文件夹安装
                        </button>
                        <button type="button" role="menuitem"
                                onClick={() => {
                                    setError('')
                                    setInstaller('url')
                                }}>从 URL 安装
                        </button>
                    </div>}
                </div>
            </div>
        </header>
        {download?.expiresAt && !error && <p className="plugins-status" role="status">
            {download.status === 'completed' ? '插件安装完成' : download.status === 'cancelled' ? '安装已取消' : '插件安装失败'} {download.pluginId}
        </p>}
        {downloading && (installer !== 'url' || !working) && <>
            <DownloadStatus progress={download}/>
            <button className="secondary-button" type="button" onClick={cancelDownload}>取消下载</button>
        </>}
        {!!state.failures?.length && <section className="plugins-issues plugins-failures" aria-label="异常插件">
            <strong role="status">有 {state.failures.length} 个插件未加载</strong>
            <p>安装兼容版本后可重新启用。若已修复文件，请点击上方「刷新」重新检测。</p>
            {state.failures.map(({key, name, id, version, reason}) => <div className="plugins-failure" key={key}>
                <div>
                    <strong>{name} {version}</strong>
                    <div>{id ?? '无有效插件 ID'}</div>
                    <div>{reason}</div>
                </div>
                <button type="button" className="secondary-button" disabled={blocked}
                        aria-label={`卸载 ${name}`} onClick={() => {
                    setConfirmation({action: 'discard', key, name})
                }}>
                    卸载
                </button>
            </div>)}
        </section>}
        {state.issues.length > 0 && <ul className="plugins-issues" role="status">
            {state.issues.map(issue => <li key={issue}>{issue}</li>)}
        </ul>}
        {startupError && <p className="account-error" role="alert">{startupError}</p>}
        {error && <p className="account-error" role="alert">{error}</p>}
        {state.safeMode && <div className="plugins-banner">
            <p>FduNav 正处于安全模式，所有插件将被禁用。</p>
            <button type="button" className="secondary-button" disabled={blocked}
                    onClick={() => {
                        if (api) void run(() => api.exitSafeMode(), () => reloadManager())
                    }}>退出安全模式
            </button>
        </div>}
        {state.application && <div className="plugins-banner">
            <p>正在使用 <strong>{state.installed.find(plugin => plugin.manifest.id === state.application)?.manifest.name}</strong> 的整窗界面。
            </p>
            <button type="button" className="secondary-button" disabled={blocked}
                    onClick={() => {
                        update(api => api.selectApplication(null));
                    }}>恢复默认界面
            </button>
        </div>}
        {!api && <p className="account-notice">请在桌面应用中管理插件。</p>}
        <div className={`plugins-layout${tab === 'market' ? ' is-market' : ''}`}>
            {tab === 'local' && <nav className="plugins-filters" aria-label="筛选已安装插件">
                {filters.map(item => <button type="button" key={item.id} className="plugins-filter"
                                             aria-pressed={filter === item.id}
                                             onClick={() => {
                                                 setFilter(item.id);
                                             }}>
                    <span>{item.label}</span>
                    <span className="plugins-filter-count">{counts[item.id]}</span>
                </button>)}
            </nav>}
            <div className="plugins-main">
                <div className="plugins-search">
                    <Icon name="search"/>
                    <input type="search" aria-label="搜索插件" placeholder="搜索插件 ID、名称或描述"
                           value={query}
                           disabled={tab === 'local' ? !state.installed.length : !marketEntries.length}
                           onChange={event => {
                               setQuery(event.target.value);
                           }}/>
                </div>
                {tab === 'local' ? (loading ? <p className="plugins-status" role="status">正在读取插件…</p> : <>
                    {visible.length > 0 && <ul className="plugins-grid" aria-label="已安装插件">
                        {visible.map(plugin => {
                            const {manifest, enabled} = plugin
                            const info = updates.find(item => item.id === manifest.id && item.currentVersion === manifest.version)
                            const current = state.application === manifest.id
                            const tags = pluginTags(plugin)
                            const capabilities = tags.map(tag => tag.value ? `${tag.label} ${tag.value}` : tag.label).join('、')
                            const permissions = [...manifest.permissions.map(permission => pluginPermissions[permission]),
                                ...(manifest.accessPermissions ?? []).map(permission => accessLabels[permission]),
                                ...manifest.hostPermissions ?? []]
                            return <li className={`plugin-card ${enabled ? 'is-enabled' : ''}`} key={manifest.id}>
                                <div className="plugin-card-head">
                                    <span className="plugin-card-icon"><Icon name="puzzle"/></span>
                                    <div className="plugin-card-heading">
                                        <h2>{manifest.name}</h2>
                                        <span className="plugin-card-meta">{manifest.id}</span>
                                    </div>
                                    <span className={`plugin-state ${enabled ? 'is-enabled' : ''}`}>
                                        <span className="plugin-state-dot" aria-hidden="true"/>
                                        {enabled ? '已启用' : '已禁用'}
                                    </span>
                                </div>
                                <div className="plugin-card-body">
                                    <p className="plugin-card-description">{manifest.description ?? '该插件未提供说明。'}</p>
                                    {pluginVersion(manifest.version, info)}
                                    {capabilities && <p className="plugin-card-detail">
                                        <span>能力</span>{capabilities}
                                    </p>}
                                    <p className="plugin-card-detail">
                                        <span>权限</span>{permissions.length ? permissions.join('、') : '无'}
                                    </p>
                                </div>
                                <div className="plugin-card-actions">
                                    {info?.status === 'available' && <button type="button" className="primary-button"
                                                                             disabled={blocked} onClick={() => {
                                        setPendingUpdate(info)
                                    }}>更新</button>}
                                    {helperIds.includes(manifest.id) &&
                                        <button type="button" className="secondary-button"
                                                title="撤销唤醒授权并停止宿主启动的助手" disabled={blocked}
                                                onClick={() => {
                                                    void run(() => {
                                                        const bridge = window.pluginNativeHelper
                                                        if (!bridge?.revoke) throw new Error('无法解除本机助手绑定。')
                                                        return bridge.revoke(manifest.id)
                                                    }, () => {
                                                        setHelperIds(ids => ids.filter(id => id !== manifest.id))
                                                    })
                                                }}>解除助手绑定</button>}
                                    {enabled && manifest.widgets?.map(widget => <button key={widget.id} type="button"
                                                                                        className="secondary-button"
                                                                                        disabled={blocked}
                                                                                        onClick={() => {
                                                                                            openWidget(manifest.id, widget.id)
                                                                                        }}>打开{widget.title}</button>)}
                                    {enabled && manifest.views?.app && !current &&
                                        <button type="button" className="secondary-button" disabled={blocked}
                                                onClick={() => {
                                                    if (api) void run(() => api.selectApplication(manifest.id), () => {
                                                        window.location.reload()
                                                    })
                                                }}>使用整窗界面</button>}
                                    <button type="button" className="secondary-button" disabled={blocked}
                                            onClick={() => {
                                                if (enabled) update(api => api.setEnabled(manifest.id, false))
                                                else setConfirmation({action: 'enable', plugin})
                                            }}>{enabled ? '禁用' : '启用'}</button>
                                    <button type="button" className="secondary-button plugin-remove" disabled={blocked}
                                            onClick={() => {
                                                setConfirmation({action: 'remove', plugin});
                                            }}>卸载
                                    </button>
                                </div>
                            </li>
                        })}
                    </ul>}
                    {!state.installed.length && !state.failures?.length && !error && <div className="plugins-empty">
                        <Icon name="puzzle"/>
                        <h2>{api ? '尚未安装插件' : '插件服务不可用'}</h2>
                        {!api && <p>请在桌面应用中使用插件功能。</p>}
                    </div>}
                    {!!state.installed.length && !visible.length && <div className="plugins-empty">
                        <Icon name="search"/>
                        <h2>没有匹配的插件</h2>
                    </div>}
                </>) : marketLoading ? (
                    <div className="plugins-empty" role="status">
                        <Icon name="refresh" className="plugins-loading-icon"/>
                        <h2>正在加载</h2>
                    </div>
                ) : (<>
                    {marketError && <p className="account-error" role="alert">{marketError}</p>}
                    {visibleMarket.length > 0 && <ul className="plugins-grid" aria-label="插件市场">
                        {visibleMarket.map(item => {
                            const installed = state.installed.find(plugin => plugin.manifest.id === item.id)
                            const info = updates.find(entry => entry.id === item.id && entry.currentVersion === installed?.manifest.version)
                            return <li className="plugin-card" key={item.id}>
                                <div className="plugin-card-head">
                                    <span className="plugin-card-icon"><Icon name="puzzle"/></span>
                                    <div className="plugin-card-heading">
                                        <div className="plugin-card-title">
                                            <h2>{item.name}</h2>
                                            <StarCount repo={item.repo}/>
                                            <PluginDocsButton id={item.id}
                                                              installedReadme={!!installed?.hasReadme}
                                                              busy={busy} onError={setError}/>
                                        </div>
                                        <span className="plugin-card-meta">{item.author}</span>
                                    </div>
                                    {installed && <span className="plugin-state is-enabled">
                                        <span className="plugin-state-dot" aria-hidden="true"/>
                                        已安装
                                    </span>}
                                </div>
                                <div className="plugin-card-body">
                                    <p className="plugin-card-description">{item.description}</p>
                                    {installed && pluginVersion(installed.manifest.version, info)}
                                </div>
                                <div className="plugin-card-actions">
                                    <button type="button" className="secondary-button plugin-repo-button"
                                            title={item.repo}
                                            onClick={() => void openPluginLink(item.repo)}>
                                        <Icon name="github"/>
                                        <span>仓库</span>
                                    </button>
                                    <button type="button" className="secondary-button"
                                            disabled={!api || busy || !installedReady || !market || info?.status === 'ahead'}
                                            onClick={() => {
                                                if (info?.status === 'available') setPendingUpdate(info)
                                                else installMarket(item.id)
                                            }}>
                                        {marketAction(info, installed)}
                                    </button>
                                    {installed && <button type="button"
                                                          className="secondary-button plugin-remove"
                                                          disabled={!api || busy || !installedReady}
                                                          onClick={() => {
                                                              setConfirmation({
                                                                  action: 'remove',
                                                                  plugin: installed
                                                              });
                                                          }}>卸载
                                    </button>}
                                </div>
                            </li>
                        })}
                    </ul>}
                    {market && market.entries.length === 0 && <div className="plugins-empty">
                        <Icon name="puzzle"/>
                        <h2>暂无插件</h2>
                    </div>}
                    {marketEntries.length > 0 && visibleMarket.length === 0 &&
                        <div className="plugins-empty">
                            <Icon name="search"/>
                            <h2>没有匹配的插件</h2>
                        </div>}
                </>)}
            </div>
        </div>
        {showProxy && updateApi && <GithubProxyDialog api={updateApi} onClose={closeProxy}/>}
        {installer === 'url' && <div className="plugins-install-backdrop" onMouseDown={event => {
            if (event.target === event.currentTarget) cancelUrlInstall()
        }}>
            <div className="plugins-install-dialog" role="dialog" aria-modal="true"
                 aria-labelledby="plugins-install-title">
                <form onSubmit={submitUrl}>
                    <h2 id="plugins-install-title">从 URL 安装插件</h2>
                    <input type="url" required autoFocus disabled={busy} placeholder="https://example.com/plugin.zip"
                           aria-label="插件压缩包地址" value={url}
                           onChange={event => {
                               setUrl(event.target.value);
                           }}/>
                    {downloading && working && <DownloadStatus progress={download}/>}
                    {error && <p className="account-error" role="alert">{error}</p>}
                    <div className="plugins-install-actions">
                        <button type="button" className="secondary-button"
                                onClick={cancelUrlInstall}>取消
                        </button>
                        <button type="submit" className="primary-button" disabled={busy || !url.trim()}>
                            {working ? '安装中…' : '安装'}
                        </button>
                    </div>
                </form>
            </div>
        </div>}
        {pendingUpdate && <ConfirmDialog title="更新插件"
                                         message={`${pendingUpdate.id} · ${pendingUpdate.currentVersion} → ${pendingUpdate.latestVersion}。更新将中断该插件的任务，权限变化后需重新启用。`}
                                         details={<div style={{
                                             whiteSpace: 'pre-wrap',
                                             overflowWrap: 'anywhere',
                                             maxHeight: '35vh',
                                             overflow: 'auto'
                                         }}>
                                             {pendingUpdate.changelog || '此版本未提供更新日志。'}
                                         </div>}
                                         confirmLabel="更新" busy={busy} onCancel={() => {
            setPendingUpdate(null)
        }} onConfirm={confirmUpdate}/>}
        {confirmation && <ConfirmDialog
            title={confirmation.action === 'enable' ? '启用插件' : '卸载插件'}
            message={confirmation.action === 'enable' ? `是否启用${confirmation.plugin.manifest.name}？`
                : confirmation.action === 'discard'
                    ? `确认卸载「${confirmation.name}」？将移除安装记录和有效目录中的插件文件，清除关联密钥，保留普通插件数据。`
                    : `是否卸载${confirmation.plugin.manifest.name}？`}
            confirmLabel={confirmation.action === 'enable' ? '启用' : '卸载'} danger={confirmation.action !== 'enable'}
            busy={busy} onCancel={() => {
            setConfirmation(null);
        }}
            onConfirm={() => {
                if (confirmation.action === 'discard') {
                    update(api => api.remove(confirmation.key))
                    return
                }
                update(api => confirmation.action === 'enable'
                    ? api.setEnabled(confirmation.plugin.manifest.id, true) : api.remove(confirmation.plugin.manifest.id));
            }}/>}
    </div>
}
