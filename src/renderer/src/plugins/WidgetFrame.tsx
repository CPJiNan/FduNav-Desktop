import {useEffect, useMemo, useState} from 'react'
import type {WidgetHostContext} from '../../../shared/plugin-widgets'
import {PluginFrame} from './PluginFrame'
import {emptyPluginState, PluginRuntime, type PluginFrameSpec} from './runtime'
import '../styles/plugins.css'

export function WidgetFrame({context}: {context: WidgetHostContext}) {
    const [state, setState] = useState(context.state)
    const runtime = useMemo(() => new PluginRuntime(emptyPluginState), [])
    const spec = useMemo<PluginFrameSpec>(() => ({
        manifest: context.manifest, surface: `widget.${context.widget.id}`, entry: context.widget.entry,
        title: context.widget.title
    }), [context])

    useEffect(() => window.pluginWidgets?.onChanged(value => {
        if (value.pluginId === context.manifest.id && value.id === context.widget.id) setState(value)
    }), [context])

    return <PluginFrame runtime={runtime} spec={spec} state={{widget: state}} fallback={error =>
        <div className="plugin-widget-error" role="alert">{error}</div>}/>
}
