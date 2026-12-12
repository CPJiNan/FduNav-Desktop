import {randomUUID} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat, mkdir, open, rename, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {isPluginId} from './plugin-manifest'

function dataPath(root: string, pluginId: string) {
    if (!isPluginId(pluginId)) throw new Error('插件 ID 无效。')
    return join(root, `${pluginId}.json`)
}

export async function readPluginData(root: string, pluginId: string, limit: number) {
    const file = dataPath(root, pluginId)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size > limit) throw new Error('插件数据文件无效。')
    const flags = process.platform === 'win32' ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW
    const handle = await open(file, flags)
    try {
        const current = await handle.stat()
        if (current.dev !== stat.dev || current.ino !== stat.ino || current.size > limit) {
            throw new Error('插件数据文件已变化。')
        }
        return await handle.readFile('utf8')
    } finally {
        await handle.close()
    }
}

export async function writePluginData(root: string, pluginId: string, serialized: string) {
    const file = dataPath(root, pluginId)
    await mkdir(root, {recursive: true})
    const temporary = `${file}.${randomUUID()}.tmp`
    try {
        await writeFile(temporary, serialized, {flag: 'wx', mode: 0o600})
        await rename(temporary, file)
    } finally {
        await rm(temporary, {force: true}).catch(() => undefined)
    }
}

export function removePluginData(root: string, pluginId: string) {
    return rm(dataPath(root, pluginId), {force: true})
}
