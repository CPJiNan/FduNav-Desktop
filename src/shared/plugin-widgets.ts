import type {Result} from './accounts'
import type {PluginDragRegion, PluginManifest} from './plugins'

export interface PluginWidget {
    id: string
    title: string
    entry: string
    width: number
    height: number
    transparent: boolean
}

export interface WidgetBounds {
    x: number
    y: number
    width: number
    height: number
}

export interface WidgetState {
    pluginId: string
    id: string
    title: string
    open: boolean
    visible: boolean
    locked: boolean
    alwaysOnTop: boolean
    bounds: WidgetBounds
}

export type WidgetPreferences = Pick<WidgetState, 'visible' | 'locked' | 'alwaysOnTop' | 'bounds'>

export interface WidgetHostContext {
    manifest: PluginManifest
    widget: PluginWidget
    state: WidgetState
}

export interface PluginWidgetsAPI {
    open(id: string): Promise<WidgetState>
    close(id: string): Promise<WidgetState>
    show(id: string): Promise<WidgetState>
    hide(id: string): Promise<WidgetState>
    getState(id: string): Promise<WidgetState>
    setLocked(id: string, locked: boolean): Promise<WidgetState>
    onChanged(callback: (state: WidgetState) => void): Promise<() => void>
    setBounds(id: string, bounds: WidgetBounds): Promise<WidgetState>
    list(): Promise<WidgetState[]>
    setDragRegions(regions: PluginDragRegion[]): Promise<void>
    setAlwaysOnTop(id: string, enabled: boolean): Promise<WidgetState>
}

export interface PluginWidgetBridge {
    widget: boolean
    context(): Promise<Result<WidgetHostContext>>
    invoke(pluginId: string, action: string, input?: unknown): Promise<Result<unknown>>
    onChanged(callback: (state: WidgetState) => void): () => void
}

export function validWidgetBounds(value: unknown): value is WidgetBounds {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const bounds = value as WidgetBounds
    return [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) &&
        Math.abs(bounds.x) <= 100000 && Math.abs(bounds.y) <= 100000 &&
        bounds.width >= 160 && bounds.height >= 120 && bounds.width <= 8192 && bounds.height <= 8192
}
