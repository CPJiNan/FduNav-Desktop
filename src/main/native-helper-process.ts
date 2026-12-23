import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat, open, realpath} from 'node:fs/promises'
import {basename, dirname, extname, isAbsolute, join, relative, sep} from 'node:path'

const maxBytes = 16 * 1024 * 1024
const unsafeText = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

async function resolveHelperPath(path: string) {
    if (!isAbsolute(path) || unsafeText.test(path) ||
        /\.asar[\\/]/i.test(path) || (process.platform === 'win32' && !/^[A-Za-z]:\\[^:]+$/.test(path))) {
        throw new Error('请选择本机的单文件 .cjs 助手。')
    }
    const file = await realpath(path)
    if (relative(path, file)) throw new Error('助手不能通过链接访问。')
    return file
}

export async function readNativeHelper(path: string, profile: string) {
    if (extname(path).toLowerCase() !== '.cjs') throw new Error('请选择本机的单文件 .cjs 助手。')
    const file = await resolveHelperPath(path)
    const plugins = await realpath(join(profile, 'plugins'))
    const child = relative(plugins, file)
    if (!(isAbsolute(child) || child.startsWith(`..${sep}`))) {
        throw new Error('助手不能位于插件目录。')
    }
    return readHelperFile(file)
}

async function helperStat(file: string, kind: 'file' | 'directory') {
    const stat = await lstat(file, {bigint: true})
    if (kind === 'directory') {
        if (!stat.isDirectory()) throw new Error('插件目录无效。')
    } else if (!stat.isFile() || stat.nlink !== 1n || stat.size < 1n || stat.size > maxBytes) {
        throw new Error('请选择独立的常规文件。')
    }
    return stat
}

export async function readPackagedHelper(root: string, entry: string) {
    if (basename(entry) !== entry || extname(entry) !== '.cjs') {
        throw new Error('插件助手入口无效。')
    }
    await helperStat(await resolveHelperPath(root), 'directory')
    const file = join(root, entry)
    if (dirname(file) !== root) throw new Error('插件助手路径不能越界。')
    return readHelperFile(await resolveHelperPath(file))
}

async function readHelperFile(file: string) {
    const stat = await helperStat(file, 'file')
    const flags = Object.hasOwn(constants, 'O_NOFOLLOW') ? constants.O_RDONLY | constants.O_NOFOLLOW : constants.O_RDONLY
    const handle = await open(file, flags)
    try {
        const current = await handle.stat({bigint: true})
        if (current.ino !== stat.ino || current.dev !== stat.dev || current.size !== stat.size ||
            !current.isFile() || current.nlink !== 1n) throw new Error('助手文件已变化。')
        const bytes = Buffer.alloc(Number(stat.size))
        let offset = 0
        while (offset < bytes.length) {
            const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset)
            if (!bytesRead) throw new Error('助手文件不完整。')
            offset += bytesRead
        }
        const after = await handle.stat({bigint: true})
        const last = await helperStat(await resolveHelperPath(file), 'file')
        if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.nlink !== 1n ||
            last.dev !== after.dev || last.ino !== after.ino || last.mtimeNs !== after.mtimeNs || last.size !== after.size) {
            throw new Error('助手文件已变化。')
        }
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        return {path: file, sha256, bytes}
    } finally {
        await handle.close()
    }
}

const builtinOnly = `
    import {isBuiltin, registerHooks} from 'node:module'
    registerHooks({
        resolve(name, context, next) {
            if (!isBuiltin(name)) throw new Error('Native helpers must be standalone')
            return next(name, context)
        }
    })
`

function localHttpsProxy(parent: NodeJS.ProcessEnv) {
    const proxy = parent.HTTPS_PROXY
    if (!proxy) return
    const match = /^https?:\/\/(?:127\.0\.0\.1|\[::1\]|localhost):([1-9][0-9]{0,4})\/?$/i.exec(proxy)
    if (!match || Number(match[1]) > 65535) return
    const local = ['localhost', '127.0.0.1', '::1', '[::1]']
    const bypass = parent.no_proxy ?? parent.NO_PROXY
    if (bypass?.split(',').some(host => host.trim() !== '' && !local.includes(host.trim().toLowerCase()))) return
    return {HTTPS_PROXY: proxy, NO_PROXY: local.join(',')}
}

export function startNativeHelper(bytes: Buffer, profile: string, packaged: boolean, bundled = false) {
    const cwd = dirname(process.execPath)
    const parent = process.env
    const inherited = {
        PATH: parent.PATH, PATHEXT: parent.PATHEXT, SYSTEMROOT: parent.SYSTEMROOT, WINDIR: parent.WINDIR,
        TEMP: parent.TEMP, TMP: parent.TMP, TMPDIR: parent.TMPDIR, HOME: parent.HOME, USERPROFILE: parent.USERPROFILE,
        APPDATA: parent.APPDATA, LOCALAPPDATA: parent.LOCALAPPDATA, PROGRAMDATA: parent.PROGRAMDATA,
        PROGRAMFILES: parent.PROGRAMFILES, 'PROGRAMFILES(X86)': parent['PROGRAMFILES(X86)'],
        LANG: parent.LANG, LC_ALL: parent.LC_ALL
    }
    const env: NodeJS.ProcessEnv = {
        ...Object.fromEntries(Object.entries(inherited).filter(([, value]) => Boolean(value))),
        ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1', FDUNAV_USER_DATA_DIR: profile
    }
    if (packaged) env.FDUNAV_INSTALL_DIR = cwd
    if (bundled) Object.assign(env, localHttpsProxy(parent))
    const child = spawn(process.execPath, [
        '--input-type=commonjs', '--no-global-search-paths', `--import=data:text/javascript,${encodeURIComponent(builtinOnly)}`, '-'
    ], {cwd, env, shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore']})

    const started = new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => {
            child.kill()
            resolve(false)
        }, 10_000)
        let grace: NodeJS.Timeout | undefined
        const fail = () => {
            clearTimeout(timeout)
            clearTimeout(grace)
            resolve(false)
        }
        child.on('error', fail)
        child.once('exit', fail)
        child.stdin.on('error', () => {
            fail()
            child.kill()
        })
        child.stdin.end(bytes, () => {
            clearTimeout(timeout)
            grace = setTimeout(() => {
                resolve(true)
            }, 500)
        })
    })
    return {child, started}
}
