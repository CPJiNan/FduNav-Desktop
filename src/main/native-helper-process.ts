import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat, open, realpath} from 'node:fs/promises'
import {basename, dirname, extname, isAbsolute, join, relative, sep} from 'node:path'

const maxBytes = 16 * 1024 * 1024
const unsafeText = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

export async function readNativeHelper(path: string, profile: string) {
    if (!isAbsolute(path) || extname(path).toLowerCase() !== '.cjs' || unsafeText.test(path) ||
        /\.asar[\\/]/i.test(path) || (process.platform === 'win32' && !/^[A-Za-z]:\\[^:]+$/.test(path))) {
        throw new Error('请选择本机的单文件 .cjs 助手。')
    }
    const file = await realpath(path)
    const plugins = await realpath(join(profile, 'plugins'))
    const child = relative(plugins, file)
    if (relative(path, file) || !(isAbsolute(child) || child.startsWith(`..${sep}`))) {
        throw new Error('助手不能位于插件目录或通过链接访问。')
    }
    return readHelperFile(file)
}

export async function readPackagedHelper(root: string, entry: string) {
    if (basename(entry) !== entry || extname(entry) !== '.cjs' || !(await lstat(root)).isDirectory()) {
        throw new Error('插件助手入口无效。')
    }
    const file = join(root, entry)
    if (dirname(file) !== root || relative(file, await realpath(file)) || /\.asar[\\/]/i.test(file)) {
        throw new Error('插件助手路径不能越界或经过链接。')
    }
    return readHelperFile(file)
}

async function readHelperFile(file: string) {
    const stat = await lstat(file, {bigint: true})
    if (!stat.isFile() || stat.nlink !== 1n || stat.size < 1n || stat.size > maxBytes) {
        throw new Error('请选择独立的常规文件。')
    }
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
        const last = await lstat(file, {bigint: true})
        if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.nlink !== 1n ||
            !last.isFile() || last.dev !== after.dev || last.ino !== after.ino || relative(file, await realpath(file))) {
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

export function startNativeHelper(bytes: Buffer, profile: string, packaged: boolean) {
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
