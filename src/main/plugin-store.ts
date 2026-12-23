import {randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {isAbsolute, join, relative, sep} from 'node:path'
import type {
    InstalledPlugin,
    MarketEntry,
    PluginLoadFailure,
    PluginManifest,
    PluginReadme,
    PluginState
} from '../shared/plugins'
import {PluginSecrets} from './plugin-secrets'
import {secureStorage} from './secure-storage'
import {extractArchive, packageRoot} from './plugin-archive'
import {isPluginAssetPath, isPluginId, parsePluginManifest, pluginEntries} from './plugin-manifest'
import {readLocalReadme} from './plugin-readme'
import {readPackagedHelper} from './native-helper-process'

interface MarketInstall {
    repo: string
    update?: { current: string; version: string }
}

type InstallReadme = Pick<PluginReadme, 'markdown' | 'repo'> & { market?: MarketEntry }

function validateUpdate(existing: Package | undefined, manifest: PluginManifest, origin?: MarketInstall) {
    if (!origin?.update) return
    if (!existing || existing.marketRepo !== origin.repo || existing.manifest.version !== origin.update.current) {
        throw new Error('插件来源或版本已变化，请重新检查更新。')
    }
    if (manifest.version.replace(/^v/, '') !== origin.update.version) throw new Error('安装包版本与发布版本不一致。')
}

interface Package extends Omit<InstalledPlugin, 'hasReadme' | 'readmeMarket'> {
    readme?: { repo?: string; market?: MarketEntry }
    directory: string
    marketRepo?: string
    nativeHelper?: { path: string; sha256: string } | { entry: string; sha256: string }
    helperHash?: string
    helperSource?: string
}

type IncomingPackage = Pick<Package, 'directory' | 'manifest' | 'helperHash'>
interface InstallOptions {
    origin: MarketInstall | string
    expectedId?: string
    signal?: AbortSignal
    document?: InstallReadme | null
}

type StoredPackage = Partial<Package> | null

interface FailedPackage {
    item: StoredPackage
    detail: PluginLoadFailure
}

function validDirectory(value: unknown): value is string {
    return typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(value)
}

function describeFailure(item: StoredPackage, error: unknown): PluginLoadFailure {
    const manifest = item?.manifest
    const id = isPluginId(manifest?.id) ? manifest.id : undefined
    let reason = '无法读取插件文件。'
    if (error instanceof SyntaxError) reason = 'plugin.json 格式错误。'
    else if (missing(error)) reason = '插件目录或文件缺失。'
    else if (error instanceof Error && !('code' in error)) reason = error.message.slice(0, 400)
    return {
        key: `failed:${randomUUID()}`, id, reason,
        name: typeof manifest?.name === 'string' && manifest.name.trim() ? manifest.name.slice(0, 80) : id ?? '未知插件',
        version: typeof manifest?.version === 'string' ? manifest.version.slice(0, 40) : undefined
    }
}

interface Catalog<T = StoredPackage> {
    installed: T[]
    application: string | null
}

const packageByteLimit = 256 * 1024 * 1024
const manifestByteLimit = 64 * 1024
const missing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
const text = (value: string) => value.replace(/^\uFEFF/, '')

function validateInstalledHelper(savedHash: string | undefined, currentHash: string | undefined,
                                 saved: PluginManifest, current: PluginManifest) {
    if (savedHash && (savedHash !== currentHash || (saved.nativeHelper && saved.nativeHelper.entry !== current.nativeHelper?.entry))) {
        throw new Error('随附助手已变化，请从可信来源重新安装插件。')
    }
}

function validBinding(item: Partial<Package>, manifest: PluginManifest) {
    const binding = item.nativeHelper
    if (!binding || typeof binding !== 'object' || typeof binding.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(binding.sha256)) return false
    if (manifest.nativeHelper) {
        return 'entry' in binding && binding.entry === manifest.nativeHelper.entry &&
            binding.entry === item.manifest?.nativeHelper?.entry && binding.sha256 === item.helperHash
    }
    return 'path' in binding && typeof binding.path === 'string' && manifest.version === item.manifest?.version
}

function consentSignature(manifest: PluginManifest): string {
    return JSON.stringify({
        permissions: [...manifest.permissions].sort(),
        hostPermissions: [...manifest.hostPermissions ?? []].sort(),
        accessPermissions: [...manifest.accessPermissions ?? []].sort(),
        views: Object.entries(manifest.views ?? {}).sort(([left], [right]) => left.localeCompare(right)),
        pages: (manifest.pages ?? []).map(page => [page.id, page.entry]).sort(([left], [right]) => left.localeCompare(right)),
        widgets: (manifest.widgets ?? []).map(widget => [widget.id, widget.entry, widget.width, widget.height, widget.transparent]).sort(),
        operations: manifest.operations ? {
            entry: manifest.operations.entry,
            overrides: [...(manifest.operations.overrides ?? [])].sort(),
            commands: [...(manifest.operations.commands ?? [])].sort(),
            tasks: [...(manifest.operations.tasks ?? [])].sort(),
        } : null,
    })
}

function createEntry(incoming: IncomingPackage, origin: MarketInstall | string, existing?: Package): Package {
    const {manifest, helperHash} = incoming
    const enabled = !!existing?.enabled && consentSignature(existing.manifest) === consentSignature(manifest)
    const entry: Package = {...incoming, enabled}
    if (typeof origin !== 'string') entry.marketRepo = origin.repo
    if (!helperHash) return entry
    entry.helperSource = typeof origin === 'string' ? origin : '插件市场 · ' + origin.repo
    const binding = existing?.nativeHelper
    if (enabled && existing?.helperSource === entry.helperSource && binding && 'entry' in binding &&
        binding.entry === manifest.nativeHelper?.entry && binding.sha256 === helperHash) entry.nativeHelper = binding
    return entry
}

function inside(root: string, path: string) {
    const child = relative(root, path)
    return !!child && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

async function copyPackage(source: string, target: string, signal?: AbortSignal) {
    const root = await realpath(source)
    const standaloneHelpers = new Set<string>()
    let files = 0
    let bytes = 0

    async function copyDirectory(directory: string, destination: string, prefix = '') {
        await mkdir(destination)
        for (const name of await readdir(directory)) {
            signal?.throwIfAborted()
            const asset = `${prefix}${name}`
            if (++files > 10_000 || !isPluginAssetPath(asset)) throw new Error('插件包包含过多文件或无效路径。')
            const from = join(directory, name)
            const to = join(destination, name)
            const stat = await lstat(from)
            if ((!stat.isFile() && !stat.isDirectory()) || !inside(root, await realpath(from))) {
                throw new Error('插件包只能包含普通文件和目录。')
            }
            if (stat.isDirectory()) {
                await copyDirectory(from, to, `${asset}/`)
                continue
            }
            if (!prefix && stat.nlink === 1 && name.endsWith('.cjs')) standaloneHelpers.add(name)
            bytes += stat.size
            if (bytes > packageByteLimit) throw new Error('插件包不能超过 256 MiB。')
            await copyFile(from, to, constants.COPYFILE_EXCL)
        }
    }

    await copyDirectory(root, target)
    return standaloneHelpers
}

export class PluginStore {
    private catalog: Catalog<Package> = {installed: [], application: null}
    private queue: Promise<unknown> = Promise.resolve()
    private issues = new Map<string, string>()
    private failures: FailedPackage[] = []
    private readError: unknown
    private readonly catalogPath: string
    private readonly packagesPath: string

    constructor(root: string, private readonly secrets = new PluginSecrets(join(root, 'secrets'), secureStorage)) {
        this.catalogPath = join(root, 'catalog.json')
        this.packagesPath = join(root, 'packages')
    }

    nativeHelperOwner(id: string) {
        return this.catalog.installed.find(item => item.manifest.id === id && item.enabled)
    }

    async readBundledHelper(owner: Package) {
        const helper = owner.manifest.nativeHelper
        if (!helper || !owner.enabled || !this.catalog.installed.includes(owner)) throw new Error('插件助手不可用。')
        const file = await readPackagedHelper(join(this.packagesPath, owner.directory), helper.entry)
        if (file.sha256 !== owner.helperHash) throw new Error('插件助手文件已变化。')
        return file
    }

    setNativeHelper(owner: Package, nativeHelper?: Package['nativeHelper']) {
        return this.change(async () => {
            if (!owner.enabled || !this.catalog.installed.includes(owner)) throw new Error('插件已停用或更换。')
            const updated = {...owner, nativeHelper}
            const installed = this.catalog.installed.map(item => item === owner ? updated : item)
            await this.save({...this.catalog, installed})
            return updated
        })
    }

    clearNativeHelpers() {
        return this.change(async () => {
            if (!this.catalog.installed.some(item => item.nativeHelper)) return
            const installed = this.catalog.installed.map(item => item.nativeHelper ? {
                ...item,
                nativeHelper: undefined
            } : item)
            await this.save({...this.catalog, installed})
        })
    }

    withSecrets<T>(id: string, action: (vault: PluginSecrets) => Promise<T>) {
        const expected = this.catalog.installed.find(plugin => plugin.manifest.id === id && plugin.enabled)
        return this.change(() => {
            if (!expected || !this.catalog.installed.includes(expected)) throw new Error('插件未启用或已更换。')
            return action(this.secrets)
        })
    }

    async load() {
        this.failures = []
        this.readError = undefined
        this.issues.clear()
        try {
            const stored: Catalog = JSON.parse(text(await readFile(this.catalogPath, 'utf8')))
            if (!Array.isArray(stored.installed)) throw new Error('插件列表无效。')
            const installed: Package[] = []
            let revoked = false
            for (const item of stored.installed) {
                try {
                    const {plugin, revoke} = await this.loadPackage(item, installed)
                    installed.push(plugin)
                    revoked ||= revoke
                } catch (error) {
                    this.failures.push({item, detail: describeFailure(item, error)})
                    if (item && typeof item === 'object') {
                        revoked ||= Object.hasOwn(item, 'nativeHelper') || item.enabled === true
                        delete item.nativeHelper
                        if (item.enabled === true) item.enabled = false
                    }
                }
            }
            const application = installed.some(item => item.manifest.id === stored.application && item.enabled && item.manifest.views?.app)
                ? stored.application : null
            if (stored.application && !application && !this.issues.has(stored.application)) {
                this.issues.set(stored.application, '原整窗插件不可用，已恢复默认界面。')
            }
            if (revoked) await this.writeCatalog({...stored, application}).catch(() => {
                this.issues.set('native-helper:save', '无法保存插件禁用和授权变更，请检查插件目录的写入权限。')
            })
            this.catalog = {installed, application}
        } catch (error) {
            this.catalog = {installed: [], application: null}
            this.issues.clear()
            if (!missing(error)) this.readError = error
        }
    }

    reload() {
        const result = this.queue.then(async () => {
            await this.load()
            this.snapshot(false)
        })
        this.queue = result.catch(() => undefined)
        return result
    }

    marketSource(id: string) {
        return this.catalog.installed.find(item => item.manifest.id === id)?.marketRepo
    }

    snapshot(safeMode: boolean): PluginState {
        if (this.readError) throw new Error('无法读取已安装插件的配置。', {cause: this.readError})
        return {
            installed: this.catalog.installed.map(({manifest, enabled, readme}) => ({
                manifest, enabled, hasReadme: !!readme, readmeMarket: readme?.market
            })),
            application: this.catalog.application,
            safeMode,
            failures: this.failures.map(failure => failure.detail),
            issues: [...this.issues.values()]
        }
    }

    async readme(id: string): Promise<PluginReadme | null> {
        const item = this.catalog.installed.find(plugin => plugin.manifest.id === id)
        if (!item?.readme) return null
        const markdown = await readLocalReadme(this.readmePath(item.directory))
        if (!markdown || !this.catalog.installed.some(plugin => plugin.directory === item.directory)) return null
        return {name: item.manifest.name, markdown, repo: item.readme.repo}
    }

    install(source: string, expectedId?: string, signal?: AbortSignal, document?: InstallReadme | null,
            origin: MarketInstall | string = '本地目录') {
        return this.change(async () => {
            await mkdir(this.packagesPath, {recursive: true})
            const directory = randomUUID()
            const target = join(this.packagesPath, directory)
            if (!inside(this.packagesPath, target) || inside(await realpath(source), target)) {
                throw new Error('请选择独立的插件包目录。')
            }
            try {
                const standaloneHelpers = await copyPackage(source, target, signal)
                const {manifest, helperHash} = await this.readPackage(directory)
                if (manifest.nativeHelper && !standaloneHelpers.has(manifest.nativeHelper.entry)) {
                    throw new Error('请使用与清单文件名一致的独立助手文件，不能使用硬链接。')
                }
                return await this.commitPackage({directory, manifest, helperHash}, {origin, expectedId, signal, document})
            } catch (error) {
                await this.deletePackage(directory)
                throw error
            }
        })
    }

    private async installReadme(entry: Package, document?: InstallReadme | null) {
        const {directory} = entry
        const target = join(this.packagesPath, directory)
        const markdown = document === undefined ? await readLocalReadme(join(target, 'README.md')) : document?.markdown
        if (markdown) {
            await writeFile(this.readmePath(directory), markdown, {flag: 'wx', mode: 0o600})
            entry.readme = {repo: document?.repo, market: document?.market}
        }
    }

    private async commitPackage(incoming: IncomingPackage, options: InstallOptions) {
        const {directory, manifest} = incoming
        const {origin, expectedId, signal, document} = options
        if (expectedId && manifest.id !== expectedId) throw new Error('插件包 id 与市场记录不一致。')
        const existing = this.catalog.installed.find(item => item.manifest.id === manifest.id)
        if (typeof origin !== 'string') validateUpdate(existing, manifest, origin)
        const replaced = this.failures.find(entry => entry.detail.id === manifest.id)
        if (!existing && !replaced && this.catalog.installed.length + this.failures.length >= 64) throw new Error('最多可安装 64 个插件。')
        const entry = createEntry(incoming, origin, existing)
        await this.installReadme(entry, document)
        if (!existing) await this.secrets.clear(manifest.id)
        const installed = existing
            ? this.catalog.installed.map(item => item === existing ? entry : item)
            : [...this.catalog.installed, entry]
        const application = this.catalog.application === manifest.id && (!manifest.views?.app || !entry.enabled)
            ? null : this.catalog.application
        await this.save({installed, application}, signal, replaced)
        this.issues.delete(manifest.id)
        if (existing) await this.deletePackage(existing.directory)
        if (replaced) await this.deleteUnusedPackage(replaced)
        return manifest.id
    }

    async installDirectory(source: string) {
        return this.install(await packageRoot(source))
    }

    async installArchive(archive: string, expectedId?: string, signal?: AbortSignal, document?: InstallReadme | null,
                         origin: MarketInstall | string = '本地压缩包') {
        const temporary = await mkdtemp(join(tmpdir(), 'fdunav-plugin-'))
        try {
            await extractArchive(archive, temporary, signal)
            return await this.install(await packageRoot(temporary), expectedId, signal, document, origin)
        } finally {
            await rm(temporary, {recursive: true, force: true}).catch(() => undefined)
        }
    }

    setEnabled(id: string, enabled: boolean) {
        return this.change(async () => {
            const plugin = this.catalog.installed.find(item => item.manifest.id === id)
            if (!plugin) throw new Error('找不到该插件。')
            if (enabled) {
                const {manifest: current, helperHash} = await this.readPackage(plugin.directory)
                if (current.id !== id || consentSignature(current) !== consentSignature(plugin.manifest) ||
                    helperHash !== plugin.helperHash || current.nativeHelper?.entry !== plugin.manifest.nativeHelper?.entry) {
                    throw new Error('插件声明已变化，请刷新后重新确认。')
                }
                const views = Object.keys(plugin.manifest.views ?? {}).filter(view => view !== 'app')
                const overrides = plugin.manifest.operations?.overrides ?? []
                const conflict = this.catalog.installed.find(item => item !== plugin && item.enabled && (
                    views.some(view => Object.hasOwn(item.manifest.views ?? {}, view)) ||
                    overrides.some(method => item.manifest.operations?.overrides?.includes(method))
                ))
                if (conflict) throw new Error(`界面或操作已由 ${conflict.manifest.name} 替换，请先禁用该插件。`)
            }
            await this.save({
                installed: this.catalog.installed.map(item => item === plugin
                    ? {...item, enabled, nativeHelper: enabled ? item.nativeHelper : undefined} : item),
                application: !enabled && this.catalog.application === id ? null : this.catalog.application
            })
            if (enabled) this.issues.delete(id)
        })
    }

    selectApplication(id: string | null) {
        return this.change(async () => {
            if (id !== null && !this.catalog.installed.some(item => item.manifest.id === id && item.enabled && item.manifest.views?.app)) {
                throw new Error('请先启用提供整窗界面的插件。')
            }
            await this.save({...this.catalog, application: id})
        })
    }

    removeFailed(key: string) {
        return this.change(async () => {
            const failure = this.failures.find(entry => entry.detail.key === key)
            if (!failure) throw new Error('异常记录已变化，请刷新后重试。')
            const id = failure.detail.id
            await this.save(this.catalog, undefined, failure)
            await this.deleteUnusedPackage(failure)
            if (!id || this.catalog.installed.some(item => item.manifest.id === id)) return
            await this.secrets.clear(id)
            return id
        })
    }

    remove(id: string) {
        return this.change(async () => {
            const plugin = this.catalog.installed.find(item => item.manifest.id === id)
            if (!plugin) throw new Error('找不到该插件。')
            await this.save({
                installed: this.catalog.installed.filter(item => item !== plugin),
                application: this.catalog.application === id ? null : this.catalog.application
            })
            this.issues.delete(id)
            try {
                await this.secrets.clear(id)
            } finally {
                await this.deletePackage(plugin.directory)
            }
        })
    }

    async asset(id: string, path: string) {
        const item = this.catalog.installed.find(plugin => plugin.manifest.id === id && plugin.enabled)
        if (!item || !isPluginAssetPath(path)) return null
        const root = join(this.packagesPath, item.directory)
        const resolvedRoot = await realpath(root)
        if (!inside(await realpath(this.packagesPath), resolvedRoot) || (await lstat(root)).isSymbolicLink()) return null
        const file = await realpath(join(root, path))
        if (!inside(resolvedRoot, file) || !(await lstat(file)).isFile()) return null
        return file
    }

    private async checkReadme(item: StoredPackage) {
        if (!item?.readme || !validDirectory(item.directory)) return
        const file = await lstat(this.readmePath(item.directory)).catch(() => null)
        if (!file?.isFile() || !file.size) delete item.readme
    }

    private async loadPackage(item: StoredPackage, installed: Package[]) {
        if (!item || !validDirectory(item.directory) || typeof item.enabled !== 'boolean') {
            throw new Error('安装记录无效。')
        }
        const saved = parsePluginManifest(item.manifest)
        const {manifest, helperHash} = await this.readPackage(item.directory)
        if (manifest.id !== saved.id) throw new Error('插件 ID 不一致。')
        validateInstalledHelper(item.helperHash, helperHash, saved, manifest)
        if (installed.some(plugin => plugin.manifest.id === manifest.id)) throw new Error('插件 ID 重复。')
        await this.checkReadme(item)
        let revoked = false
        const changed = consentSignature(manifest) !== consentSignature(saved)
        if (item.nativeHelper && (!item.enabled || changed || !validBinding(item, manifest))) {
            delete item.nativeHelper
            revoked = true
        }
        if (changed && item.enabled) this.issues.set(saved.id, `「${manifest.name}」的声明已变化，请重新确认启用。`)
        return {
            plugin: {...item, directory: item.directory, manifest, helperHash, enabled: item.enabled && !changed},
            revoke: revoked
        }
    }

    private async deleteUnusedPackage(failure: FailedPackage) {
        const directory = failure.item?.directory
        if (!validDirectory(directory) || this.catalog.installed.some(item => item.directory === directory) ||
            this.failures.some(entry => entry.item?.directory === directory)) return
        await this.deletePackage(directory)
    }

    private readmePath(directory: string) {
        return join(this.packagesPath, directory + '.readme.md')
    }

    private async readPackage(directory: string) {
        const root = join(this.packagesPath, directory)
        if (!(await lstat(root)).isDirectory()) throw new Error('插件目录无效。')
        const path = join(root, 'plugin.json')
        const stat = await lstat(path).catch((error: unknown) => {
            if (missing(error)) throw new Error('插件包缺少 plugin.json。')
            throw error
        })
        if (!stat.isFile() || stat.size > manifestByteLimit) throw new Error('插件配置文件无效。')
        const manifest = parsePluginManifest(JSON.parse(text(await readFile(path, 'utf8'))))
        const resolvedRoot = await realpath(root)
        for (const entry of new Set(pluginEntries(manifest))) {
            const file = join(root, entry)
            if (!(await lstat(file).catch(() => null))?.isFile() || !inside(resolvedRoot, await realpath(file))) {
                throw new Error(`插件入口 ${entry} 不可用。`)
            }
        }
        const helperHash = manifest.nativeHelper
            ? (await readPackagedHelper(root, manifest.nativeHelper.entry)).sha256 : undefined
        return {manifest, helperHash}
    }

    private async save(catalog: Catalog<Package>, signal?: AbortSignal, removed?: FailedPackage) {
        const remaining = this.failures.filter(entry => entry !== removed)
        const installed = [...catalog.installed, ...remaining.map(entry => entry.item)]
        await this.writeCatalog({...catalog, installed}, signal)
        this.failures = remaining
        this.catalog = catalog
    }

    private async writeCatalog(catalog: Catalog, signal?: AbortSignal) {
        const temporary = `${this.catalogPath}.${randomUUID()}.tmp`
        try {
            await mkdir(this.packagesPath, {recursive: true})
            await writeFile(temporary, JSON.stringify(catalog), {flag: 'wx'})
            signal?.throwIfAborted()
            await rename(temporary, this.catalogPath)
        } finally {
            await rm(temporary, {force: true}).catch(() => undefined)
        }
    }

    private change<T>(action: () => Promise<T>): Promise<T> {
        const result = this.queue.then(() => {
            this.snapshot(false)
            return action()
        })
        this.queue = result.catch(() => undefined)
        return result
    }

    private async deletePackage(directory: string) {
        const target = join(this.packagesPath, directory)
        if (!inside(this.packagesPath, target)) return
        try {
            await rm(this.readmePath(directory), {force: true})
            const stat = await lstat(target)
            if (stat.isSymbolicLink()) await rm(target)
            else if (inside(await realpath(this.packagesPath), await realpath(target))) await rm(target, {
                recursive: true,
                force: true
            })
        } catch (error) {
            if (!missing(error)) console.error('无法删除插件文件', error)
        }
    }
}
