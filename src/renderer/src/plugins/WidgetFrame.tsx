import {useEffect, useMemo, useState} from 'react'
import type {WidgetHostContext} from '../../../shared/plugin-widgets'
import {PluginFrame} from './PluginFrame'
import {emptyPluginState, type PluginFrameSpec, PluginRuntime} from './runtime'
import '../styles/plugins.css'

export function WidgetFrame({context}: { context: WidgetHostContext }) {
    const [state, setState] = useState(context.state)
    const runtime = useMemo(() => new PluginRuntime(emptyPluginState), [])
    const spec = useMemo<PluginFrameSpec>(() => ({
        manifest: context.manifest, surface: `widget.${context.widget.id}`, entry: context.widget.entry,
        title: context.widget.title
    }), [context])

    useEffect(() => {
        const bridge = window.pluginWidgets
        if (!bridge) return
        let active = true
        let changed = false
        const unsubscribe = bridge.onChanged(value => {
            if (active && value.pluginId === context.manifest.id && value.id === context.widget.id) {
                changed = true
                setState(value)
            }
        })
        void bridge.context().then(result => {
            if (active && !changed && result.ok) setState(result.data.state)
        }).catch(error => {
            console.error('无法读取桌面组件状态', error)
        })
        return () => {
            active = false
            unsubscribe()
        }
    }, [context])

    return <PluginFrame runtime={runtime} spec={spec} state={{widget: state}} onNavigate={route => {
        void window.pluginWidgets?.invoke(context.manifest.id, 'navigate', {route})
    }} fallback={error =>
        <div className="plugin-widget-error" role="alert">{error}</div>}/>
}
