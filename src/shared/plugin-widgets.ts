import type {Result} from './accounts'
import type {PluginDragRegion, PluginManifest, PluginRoute} from './plugins'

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

export interface WidgetNavigateEvent {
    route: PluginRoute
    pluginId: string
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

    getWorkArea(): Promise<WidgetBounds>

    setIgnoreMouseEvents(ignore: boolean): Promise<void>
}

export interface PluginWidgetBridge {
    widget: boolean

    context(): Promise<Result<WidgetHostContext>>

    invoke(pluginId: string, action: string, input?: unknown): Promise<Result<unknown>>

    onChanged(callback: (state: WidgetState) => void): () => void
}

export const minWidgetWidth = 160
export const minWidgetHeight = 120
export const maxWidgetSize = 8192

export function validWidgetSize(width: number, height: number): boolean {
    return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width >= minWidgetWidth &&
        height >= minWidgetHeight && width <= maxWidgetSize && height <= maxWidgetSize
}

function validRegionCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 20000
}

export function validDragRegion(value: unknown): value is PluginDragRegion {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const region = value as Partial<PluginDragRegion>
    return validRegionCoordinate(region.x) && validRegionCoordinate(region.y) &&
        validRegionCoordinate(region.width) && validRegionCoordinate(region.height)
}

export function validWidgetBounds(value: unknown): value is WidgetBounds {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const bounds = value as WidgetBounds
    return Number.isSafeInteger(bounds.x) && Number.isSafeInteger(bounds.y) &&
        Math.abs(bounds.x) <= 100000 && Math.abs(bounds.y) <= 100000 &&
        validWidgetSize(bounds.width, bounds.height)
}
