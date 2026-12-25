import {useEffect, useMemo, useRef, useState} from 'react'
import {
    type BuiltinPage,
    type BuiltinSetting,
    isPluginSettingRoute,
    pluginBuiltinPages,
    type PluginDragRegion,
    type PluginManagerTab,
    type PluginRoute,
    type PluginSettingRoute,
    type PluginViewState
} from '../../../shared/plugins'
import type {WidgetNavigateEvent} from '../../../shared/plugin-widgets'
import type {AppSetup} from '../useAppSetup'
import {PluginFrame, type PluginPageActions, type PluginPageNavigation} from './PluginFrame'
import {AppWithSetup} from '../App'
import {PluginPanel} from './PluginPanel'
import {SettingsView} from './SettingsView'
import type {PluginFrameSpec, PluginRuntime} from './runtime'

interface Props {
    runtime: PluginRuntime
    spec: PluginFrameSpec
    session: AppSetup
    state?: PluginViewState
    managerRequest?: { tab: PluginManagerTab; seq: number } | null
    navigateRequest?: (WidgetNavigateEvent & { seq: number }) | null
    onOpenSettings: (route: PluginSettingRoute, pluginId: string) => void
    onError: (error: string) => void
}

const clamp = (value: number, max: number) => Math.min(Math.max(0, value), Math.max(0, max))

function viewportRegion(region: PluginDragRegion): PluginDragRegion {
    const x = clamp(region.x, window.innerWidth)
    const y = clamp(region.y, window.innerHeight)
    return {
        x,
        y,
        width: Math.max(1, Math.min(region.width, window.innerWidth - x)),
        height: Math.max(1, Math.min(region.height, window.innerHeight - y))
    }
}

function settingsRegion(region: PluginDragRegion) {
    if (!region.width || !region.height || region.x >= window.innerWidth || region.y >= window.innerHeight) {
        throw new Error('设置区域必须位于当前窗口内。')
    }
    return viewportRegion(region)
}

export function ApplicationFrame({
                                     runtime,
                                     spec,
                                     session,
                                     state,
                                     managerRequest,
                                     navigateRequest,
                                     onOpenSettings,
                                     onError
                                 }: Props) {
    const [page, setPage] = useState<{ route: string; region: PluginDragRegion } | null>(null)
    const listeners = useRef(new Set<(route: PluginRoute) => void>())
    const pendingRoute = useRef<PluginRoute | null>(null)
    const navigation = useMemo<PluginPageNavigation>(() => ({
        subscribe(callback) {
            listeners.current.add(callback)
            const route = pendingRoute.current
            if (route) {
                pendingRoute.current = null
                callback(route)
            }
            return () => {
                listeners.current.delete(callback)
            }
        },
        publish(route) {
            const target = route.startsWith('plugin.') ? runtime.resolve(route) : route
            setPage(current => current?.route === target ? current : null)
            pendingRoute.current = listeners.current.size ? null : route
            for (const callback of [...listeners.current]) callback(route)
        }
    }), [runtime])
    const actions: PluginPageActions = {
        open(route, region) {
            if (!runtime.pages.has(route) && route !== 'settings.plugins' &&
                !pluginBuiltinPages.some(page => 'page.' + page === route)) throw new Error('无法挂载该页面。')
            setPage({route, region: viewportRegion(region)})
        },
        setRegion(region) {
            setPage(current => current && !isPluginSettingRoute(current.route)
                ? {...current, region: viewportRegion(region)} : current)
        },
        close() {
            setPage(current => current && !isPluginSettingRoute(current.route) ? null : current)
        }
    }
    const settingsActions: PluginPageActions<PluginSettingRoute> = {
        open(route, region) {
            if (!session.tabAllowed(route.slice(9) as BuiltinSetting)) throw new Error('请先完成账号与消息偏好设置。')
            setPage({route, region: settingsRegion(region)})
        },
        setRegion(input) {
            const region = settingsRegion(input)
            setPage(current => current && isPluginSettingRoute(current.route) ? {...current, region} : current)
        },
        close() {
            setPage(current => current && isPluginSettingRoute(current.route) ? null : current)
        }
    }
    const setting = isPluginSettingRoute(page?.route) ? page.route.slice(9) as BuiltinSetting : undefined
    const pageSpec = page ? runtime.pages.get(page.route) : undefined
    const builtin = page?.route.startsWith('page.') ? page.route.slice(5) as BuiltinPage : undefined
    const available = setting ? session.tabAllowed(setting) : !!pageSpec || !!builtin || page?.route === 'settings.plugins'

    useEffect(() => {
        if (page && !available) setPage(null)
    }, [page, available])

    useEffect(() => {
        if (navigateRequest?.seq) {
            try {
                navigation.publish(navigateRequest.route)
            } catch {
                pendingRoute.current = null
            }
        } else if (managerRequest?.seq) navigation.publish('settings.plugins')
        else pendingRoute.current = null
    }, [managerRequest, navigateRequest, navigation])

    function navigate(route: PluginRoute, pluginId: string) {
        if (isPluginSettingRoute(route)) {
            onOpenSettings(route, pluginId)
            return
        }
        navigation.publish(route)
    }

    return <>
        <PluginFrame runtime={runtime} spec={spec} state={{...state, setup: session.setup}} pageActions={actions}
                     pageNavigation={navigation}
                     settingsActions={settingsActions} onOpenSettings={onOpenSettings} onError={onError}/>
        {page && available && <div key={page.route}
                                   className={setting ? 'plugin-page-layer plugin-settings-layer' : 'plugin-page-layer'}
                                   style={{
                                       left: page.region.x, top: page.region.y, width: page.region.width,
                                       height: page.region.height, maxWidth: `calc(100vw - ${page.region.x}px)`,
                                       maxHeight: `calc(100vh - ${page.region.y}px)`
                                   }}>
            {setting ? <SettingsView runtime={runtime} id={setting} session={session}
                                     onOpenSettings={onOpenSettings} onNavigate={navigate}/>
                : builtin ? <AppWithSetup runtime={runtime} session={session} embeddedPage={builtin}/>
                    : page.route === 'settings.plugins' ? <PluginPanel/>
                        : pageSpec && <PluginFrame runtime={runtime} spec={pageSpec} onNavigate={navigate}
                                                   onOpenSettings={onOpenSettings}/>}
        </div>}
    </>
}
