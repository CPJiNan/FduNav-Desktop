import {type FileHandle, mkdir, open, readdir, stat, writeFile} from 'node:fs/promises'
import {dirname, isAbsolute, join, relative, sep} from 'node:path'
import {crc32, inflateRawSync} from 'node:zlib'
import {isPluginAssetPath} from './plugin-manifest'

const packageByteLimit = 256 * 1024 * 1024
const entryLimit = 10_000
const directoryByteLimit = 64 * 1024 * 1024
const eocdSignature = 0x06054b50
const centralSignature = 0x02014b50
const localSignature = 0x04034b50

function normalizeName(value: string) {
    let name = value.replaceAll('\\', '/')
    while (name.startsWith('./')) name = name.slice(2)
    return name
}

function safeName(name: string) {
    if (!name || name.length > 1024 || name.includes('\0') || name.startsWith('/')) return false
    const path = name.endsWith('/') ? name.slice(0, -1) : name
    const parts = path.split('/')
    return parts.every(part => part.length > 0 && part !== '.' && part !== '..') && isPluginAssetPath(path)
}

function target(root: string, name: string) {
    const path = join(root, name)
    const child = relative(root, path)
    if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
        throw new Error('插件压缩包包含无效路径。')
    }
    return path
}

function findEnd(buffer: Buffer) {
    for (let index = buffer.length - 22; index >= 0; index--) {
        if (buffer.readUInt32LE(index) === eocdSignature && index + 22 + buffer.readUInt16LE(index + 20) === buffer.length) {
            return index
        }
    }
    return -1
}

async function exists(path: string) {
    return (await stat(path).catch(() => null))?.isFile() === true
}

async function readExact(handler: FileHandle, buffer: Buffer, position: number) {
    let read = 0
    while (read < buffer.length) {
        const {bytesRead} = await handler.read(buffer, read, buffer.length - read, position + read)
        if (bytesRead === 0) throw new Error('插件压缩包内容不完整。')
        read += bytesRead
    }
}

export async function extractArchive(archive: string, directory: string, signal?: AbortSignal) {
    const handler = await open(archive, 'r')
    try {
        const {size} = await handler.stat()
        const tail = Math.min(size, 22 + 65_535)
        const buffer = Buffer.alloc(tail)
        await readExact(handler, buffer, size - tail)
        const end = findEnd(buffer)
        if (end < 0) throw new Error('插件压缩包格式无效。')
        const entries = buffer.readUInt16LE(end + 10)
        const directoryBytes = buffer.readUInt32LE(end + 12)
        const directoryOffset = buffer.readUInt32LE(end + 16)
        if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0 || entries === 0xffff ||
            directoryBytes === 0xffffffff || directoryOffset === 0xffffffff) {
            throw new Error('不支持该插件压缩包格式。')
        }
        if (buffer.readUInt16LE(end + 8) !== entries) throw new Error('不支持分卷插件压缩包。')
        if (entries === 0 || entries > entryLimit) throw new Error('插件压缩包包含过多文件或为空。')
        if (directoryBytes > directoryByteLimit || directoryOffset + directoryBytes > size - tail + end) {
            throw new Error('插件压缩包格式无效。')
        }
        const central = Buffer.alloc(directoryBytes)
        await readExact(handler, central, directoryOffset)
        let offset = 0
        let total = 0
        let files = 0
        for (let index = 0; index < entries; index++) {
            signal?.throwIfAborted()
            if (offset + 46 > central.length || central.readUInt32LE(offset) !== centralSignature) {
                throw new Error('插件压缩包格式无效。')
            }
            const flags = central.readUInt16LE(offset + 8)
            const method = central.readUInt16LE(offset + 10)
            const checksum = central.readUInt32LE(offset + 16)
            const compressedBytes = central.readUInt32LE(offset + 20)
            const plainBytes = central.readUInt32LE(offset + 24)
            const nameBytes = central.readUInt16LE(offset + 28)
            const extraBytes = central.readUInt16LE(offset + 30)
            const commentBytes = central.readUInt16LE(offset + 32)
            const attributes = central.readUInt32LE(offset + 38)
            const localOffset = central.readUInt32LE(offset + 42)
            if (offset + 46 + nameBytes + extraBytes + commentBytes > central.length) throw new Error('插件压缩包目录不完整。')
            const name = normalizeName(central.toString('utf8', offset + 46, offset + 46 + nameBytes))
            offset += 46 + nameBytes + extraBytes + commentBytes
            if (flags & 0x1 || (method !== 0 && method !== 8) || !safeName(name)) {
                throw new Error('插件压缩包包含加密、压缩方式异常或路径无效的文件。')
            }
            const mode = (attributes >>> 16) & 0xffff
            const type = mode & 0xf000
            if (type !== 0 && type !== 0x4000 && type !== 0x8000) {
                throw new Error('插件压缩包只能包含普通文件和目录。')
            }
            const path = target(directory, name)
            if (name.endsWith('/')) {
                await mkdir(path, {recursive: true})
                continue
            }
            total += plainBytes
            if (++files > entryLimit || total > packageByteLimit) throw new Error('插件压缩包不能超过 256 MiB。')
            if (localOffset + 30 > directoryOffset) throw new Error('插件压缩包格式无效。')
            const local = Buffer.alloc(30)
            await readExact(handler, local, localOffset)
            if (local.readUInt32LE(0) !== localSignature) throw new Error('插件压缩包格式无效。')
            const dataOffset = localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
            if (compressedBytes > packageByteLimit || dataOffset + compressedBytes > directoryOffset) {
                throw new Error('插件压缩包格式无效。')
            }
            const compressed = Buffer.alloc(compressedBytes)
            if (compressedBytes > 0) await readExact(handler, compressed, dataOffset)
            let plain: Buffer
            if (method === 0) {
                plain = compressed
            } else {
                try {
                    plain = inflateRawSync(compressed, {maxOutputLength: plainBytes || 1})
                } catch {
                    throw new Error('插件压缩包内容损坏。')
                }
            }
            if (plain.length !== plainBytes || crc32(plain) !== checksum) throw new Error('插件压缩包内容损坏。')
            await mkdir(dirname(path), {recursive: true})
            await writeFile(path, plain, {flag: 'wx', mode: 0o644})
        }
    } finally {
        await handler.close()
    }
}

export async function packageRoot(directory: string) {
    if (await exists(join(directory, 'plugin.json'))) return directory
    const entries = await readdir(directory, {withFileTypes: true}).catch(() => [])
    const folders = entries.filter(entry => entry.isDirectory() &&
        entry.name !== '__MACOSX' && !entry.name.startsWith('.'))
    if (folders.length === 1 && await exists(join(directory, folders[0].name, 'plugin.json'))) {
        return join(directory, folders[0].name)
    }
    return directory
}
