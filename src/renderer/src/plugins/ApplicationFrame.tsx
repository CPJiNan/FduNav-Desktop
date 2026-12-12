import {type ReactNode, useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {PluginDragRegion, PluginManagerTab, PluginRoute, PluginViewState} from '../../../shared/plugins'
import type {WidgetNavigateEvent} from '../../../shared/plugin-widgets'
import {PluginFrame, type PluginPageActions, type PluginPageNavigation} from './PluginFrame'
import type {PluginFrameSpec, PluginRuntime} from './runtime'

interface Props {
    runtime: PluginRuntime
    spec: PluginFrameSpec
    state?: PluginViewState
    managerRequest?: { tab: PluginManagerTab; seq: number } | null
    navigateRequest?: (WidgetNavigateEvent & { seq: number }) | null
    fallback: (error: string) => ReactNode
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

export function ApplicationFrame({runtime, spec, state, managerRequest, navigateRequest, fallback}: Props) {
    const [page, setPage] = useState<{ route: string; region: PluginDragRegion } | null>(null)
    const listeners = useRef(new Set<(route: PluginRoute) => void>())
    const navigation = useMemo<PluginPageNavigation>(() => ({
        subscribe(callback) {
            listeners.current.add(callback)
            return () => {
                listeners.current.delete(callback)
            }
        },
        publish(route) {
            for (const callback of [...listeners.current]) callback(route)
        }
    }), [])
    const actions = useMemo<PluginPageActions>(() => ({
        open: (route, region) => {
            setPage({route, region: viewportRegion(region)});
        },
        setRegion: region => {
            setPage(current => current ? {
                route: current.route,
                region: viewportRegion(region)
            } : current);
        },
        close: () => {
            setPage(null);
        }
    }), [])
    const closePage = useCallback(() => {
        setPage(null);
    }, [])
    const pageSpec = page ? runtime.pages.get(page.route) : undefined

    useEffect(() => {
        if (page && !pageSpec) setPage(null)
    }, [page, pageSpec])

    useEffect(() => {
        if (!managerRequest || managerRequest.seq === 0) return
        setPage(null)
        navigation.publish('settings.plugins')
    }, [managerRequest, navigation])

    useEffect(() => {
        if (!navigateRequest || navigateRequest.seq === 0) return
        setPage(null)
        navigation.publish(navigateRequest.route)
    }, [navigateRequest, navigation])

    return <>
        <PluginFrame runtime={runtime} spec={spec} state={state} pageActions={actions} pageNavigation={navigation}
                     onError={closePage} fallback={fallback}/>
        {page && pageSpec && <div className="plugin-page-layer"
                                  style={{
                                      left: page.region.x, top: page.region.y, width: page.region.width,
                                      height: page.region.height
                                  }}>
            <PluginFrame key={page.route} runtime={runtime} spec={pageSpec} state={{}} onNavigate={route => {
                setPage(null)
                navigation.publish(route)
            }}/>
        </div>}
    </>
}
