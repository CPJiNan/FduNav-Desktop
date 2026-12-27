export const defaultLayout = ['agenda', 'todos', 'card', 'library', 'news', 'mail', 'weather'] as const
export type WidgetId = typeof defaultLayout[number]
export type SizeTarget = WidgetId | 'banner'
export type WidgetSize = {height?: number; width?: 'half' | 'full' | number}
export type DashboardLayout = {order: WidgetId[]; sizes: Partial<Record<SizeTarget, WidgetSize>>}

export const minHeight = (id: SizeTarget) => id === 'banner' ? 144 : 96
export const maxHeight = 4096
export const minWidth = (id: SizeTarget) => id === 'card' || id === 'library' ? 148 : 280
export const maxWidth = 4096

export function readDashboardLayout(input: unknown): DashboardLayout | null {
    const value = Array.isArray(input) ? {order: input, sizes: {}} : input
    if (!value || typeof value !== 'object' || !('order' in value) || !('sizes' in value)) return null
    const {order, sizes} = value
    if (!Array.isArray(order) || !order.every(id => defaultLayout.includes(id)) ||
        new Set(order).size !== order.length || !sizes || typeof sizes !== 'object' || Array.isArray(sizes)) return null
    const result: DashboardLayout = {order, sizes: {}}
    for (const [key, size] of Object.entries(sizes)) {
        if (key !== 'banner' && !defaultLayout.some(id => id === key)) return null
        if (!size || typeof size !== 'object' || Array.isArray(size)) return null
        const id = key as SizeTarget
        const {width, height} = size
        if (width !== undefined && (id === 'banner' || (width !== 'half' && width !== 'full' &&
            (!Number.isInteger(width) || width < minWidth(id) || width > maxWidth)))) return null
        if (height !== undefined && (!Number.isInteger(height) || height < minHeight(id) || height > maxHeight)) return null
        result.sizes[id] = {width, height}
    }
    return result
}
