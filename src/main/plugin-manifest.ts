import {legacyManifest} from '../plugin-sdk/legacy-api'
import {c0Control} from '../shared/control-characters.ts'
import {extname} from 'node:path'
import {
    type IconName,
    isIconName,
    pluginApiVersion,
    type PluginManifest,
    type PluginView,
    pluginViews
} from '../shared/plugins'

import {valid, validRange} from 'semver'
import {validWidgetSize} from '../shared/plugin-widgets'

function record(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

const text = (value: unknown, limit: number): value is string =>
    typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !c0Control.test(value)

export function isPluginId(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 64 && value.split('.').every(part => /^[a-z][a-z0-9-]*$/.test(part))
}

const isLocalId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value)

export function isTaskType(value: unknown): value is string {
    return typeof value === 'string' && /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(value)
}

export function isPluginAssetPath(value: unknown): value is string {
    return typeof value === 'string' && value.length <= 1024 && value.split('/').every(part =>
        part.length > 0 && !c0Control.test(part) && !/[<>:"\\|?*]|[. ]$/.test(part) &&
        !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))
}

function entry(value: unknown): string {
    if (!isPluginAssetPath(value) || extname(value).toLowerCase() !== '.html') throw new Error('插件入口必须是包内的 HTML 文件。')
    return value
}

function pageIcon(value: unknown): IconName | undefined {
    if (value === undefined) return undefined
    if (!isIconName(value)) throw new Error('插件页面图标无效。')
    return value
}

function uniqueList<T>(value: unknown, valid: (item: unknown) => item is T, label: string): T[] {
    if (value === undefined) return []
    if (Array.isArray(value) && value.length <= 32) {
        const unsupported = value.filter(item => typeof item === 'string' && !valid(item))
        if (unsupported.length) throw new Error(`不支持的${label}：${unsupported.join('、').slice(0, 320)}。`)
    }
    if (!Array.isArray(value) || value.length > 32 || !value.every(valid) || new Set(value).size !== value.length) {
        throw new Error(`插件的${label}无效或存在重复项。`)
    }
    return value
}

export function parsePluginManifest(value: unknown): PluginManifest {
    const input = record(value)
    if (input?.apiVersion !== pluginApiVersion && input?.apiVersion !== 1) {
        const version = typeof input?.apiVersion === 'number' ? input.apiVersion : '未知'
        throw new Error(`插件 API 版本为 ${version}，宿主支持版本 1 和 ${pluginApiVersion}。`)
    }
    const {id, name, version, description} = input
    if (!isPluginId(id) || !text(name, 80) || !text(version, 40) ||
        (description !== undefined && !text(description, 280))) throw new Error('插件的 ID、名称、版本或简介格式无效。')
    const main = input.main
    if (input.apiVersion === pluginApiVersion) {
        if (!valid(version) || version.startsWith('v')) throw new Error('插件版本必须符合 SemVer。')
        for (const field of ['permissions', 'hostPermissions', 'accessPermissions', 'operations']) {
            if (field in input) throw new Error(`API 2 不支持旧字段 ${field}。`)
        }
        if (main !== undefined && (!isPluginAssetPath(main) || !/\.[cm]?js$/.test(main))) throw new Error('后台入口必须是包内 JavaScript 文件。')
    }
    const dependencies: Record<string, string> = {}
    if (input.apiVersion === pluginApiVersion && input.dependencies !== undefined) {
        const declared = record(input.dependencies)
        if (!declared) throw new Error('插件依赖配置无效。')
        for (const [key, range] of Object.entries(declared)) {
            if (!isPluginId(key) || key === id || !text(range, 128) || !validRange(range)) throw new Error(`插件依赖 ${key} 无效。`)
            dependencies[key] = range
        }
    }
    const views: PluginManifest['views'] = {}
    if (input.views !== undefined) {
        const declared = record(input.views)
        if (!declared) throw new Error('插件界面配置无效。')
        for (const [key, path] of Object.entries(declared)) {
            if (!pluginViews.includes(key as PluginView)) throw new Error(`不支持的插件界面 ${key}。`)
            views[key as PluginView] = entry(path)
        }
    }
    const pages = uniqueList(input.pages, (item): item is Record<string, unknown> => !!record(item), '页面').map(page => {
        if (!isLocalId(page.id) || !text(page.title, 48)) throw new Error('插件页面的 ID 或标题无效。')
        return {id: page.id, title: page.title.trim(), entry: entry(page.entry), icon: pageIcon(page.icon)}
    })
    if (new Set(pages.map(page => page.id)).size !== pages.length) throw new Error('插件页面 ID 重复。')

    const widgets = uniqueList(input.widgets, (item): item is Record<string, unknown> => !!record(item), '桌面组件').map(widget => {
        if (!isLocalId(widget.id) || !text(widget.title, 48) || typeof widget.width !== 'number' ||
            typeof widget.height !== 'number' || !validWidgetSize(widget.width, widget.height) ||
            typeof widget.transparent !== 'boolean') throw new Error('桌面组件配置无效。')
        return {
            id: widget.id, title: widget.title.trim(), entry: entry(widget.entry),
            width: widget.width, height: widget.height, transparent: widget.transparent
        }
    })
    if (widgets.length > 4 || new Set(widgets.map(widget => widget.id)).size !== widgets.length) throw new Error('桌面组件数量或 ID 无效。')
    const base = {id, name: name.trim(), version: version.trim(), description, dependencies, views, pages, widgets}
    if (input.apiVersion === 1) return legacyManifest(input, base, {
        entry,
        local: isLocalId,
        task: isTaskType,
        list: uniqueList
    })
    if (!Object.keys(views).length && !pages.length && !widgets.length && !main) throw new Error('插件需提供界面、页面、组件或后台。')
    return {...base, apiVersion: pluginApiVersion, main: typeof main === 'string' ? main : undefined}
}

export function pluginEntries(manifest: PluginManifest): string[] {
    return [...Object.values(manifest.views ?? {}), ...manifest.pages?.map(page => page.entry) ?? [],
        ...manifest.widgets?.map(widget => widget.entry) ?? [],
        ...manifest.main ? [manifest.main] : [],
        ...manifest.apiVersion === 1 && manifest.operations ? [manifest.operations.entry] : []]
}
