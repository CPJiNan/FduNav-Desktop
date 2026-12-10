import {readdir, readFile, writeFile} from 'node:fs/promises'
import {join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {crc32, deflateRawSync} from 'node:zlib'

const root = fileURLToPath(new URL('./dist/', import.meta.url))
const destination = fileURLToPath(new URL('./package.zip', import.meta.url))
const files = []
async function collect(path) {
    for (const entry of await readdir(path, {withFileTypes: true})) {
        const file = join(path, entry.name)
        if (entry.isDirectory()) await collect(file)
        else if (entry.isFile()) files.push(file)
        else throw new Error('Invalid plugin file: ' + file)
    }
}
await collect(root)
if (!files.length || files.length > 10000) throw new Error('Invalid package file count')
const local = [], central = []
let offset = 0
for (const file of files.sort()) {
    const name = Buffer.from(relative(root, file).replaceAll('\\', '/'))
    const bytes = await readFile(file)
    const data = deflateRawSync(bytes)
    const checksum = crc32(bytes)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x800, 6)
    header.writeUInt16LE(8, 8)
    header.writeUInt32LE(checksum, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(bytes.length, 22)
    header.writeUInt16LE(name.length, 26)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50, 0)
    directory.writeUInt16LE(20, 4)
    directory.writeUInt16LE(20, 6)
    directory.writeUInt16LE(0x800, 8)
    directory.writeUInt16LE(8, 10)
    directory.writeUInt32LE(checksum, 16)
    directory.writeUInt32LE(data.length, 20)
    directory.writeUInt32LE(bytes.length, 24)
    directory.writeUInt16LE(name.length, 28)
    directory.writeUInt32LE(offset, 42)
    local.push(header, name, data)
    central.push(directory, name)
    offset += header.length + name.length + data.length
}
const directory = Buffer.concat(central)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0)
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(directory.length, 12)
end.writeUInt32LE(offset, 16)
await writeFile(destination, Buffer.concat([...local, directory, end]))
console.log(destination)
