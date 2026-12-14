import {type BrowserWindow, dialog} from 'electron'
import {openAsBlob} from 'node:fs'
import {withRegularFile} from './plugin-data-file'
import {basename, extname, isAbsolute} from 'node:path'

export class FileSelectionError extends Error {
}

async function readAttachment(path: string, extensions: unknown) {
    if (!isAbsolute(path) || path.includes('\0')) throw new FileSelectionError('附件路径无效')
    const name = basename(path)
    if (/[\p{Cc}\p{Cf}]/u.test(name)) throw new FileSelectionError('无效的附件')
    if (Array.isArray(extensions) && extensions.length && !extensions.some((item: unknown) =>
        typeof item === 'string' && item.toLowerCase() === extname(name).slice(1).toLowerCase())) {
        throw new FileSelectionError('文件扩展名不符合要求')
    }
    const blob = await withRegularFile(path, Number.MAX_SAFE_INTEGER, async handle => {
        const before = await handle.stat({bigint: true})
        const content = await openAsBlob(path, {type: 'application/octet-stream'})
        const after = await handle.stat({bigint: true})
        if (before.mtimeNs !== after.mtimeNs || before.size !== BigInt(content.size)) {
            throw new FileSelectionError('附件已变化，请重新选择')
        }
        return content
    }).catch(() => {
        throw new FileSelectionError('无法读取附件，请确认文件为普通文件且未发生变化后重新选择')
    })
    if (!blob.size) throw new FileSelectionError('附件不能为空')
    return {name, blob}
}

export type Attachment = NonNullable<Awaited<ReturnType<typeof readAttachment>>>

export async function selectFiles(parent: BrowserWindow, options: {
    title: string
    buttonLabel: string
    extensions?: unknown
    multiple?: boolean
}, check: () => void) {
    const choice = await dialog.showOpenDialog(parent, {
        title: options.title, buttonLabel: options.buttonLabel,
        properties: options.multiple ? ['openFile', 'multiSelections'] : ['openFile']
    })
    check()
    if (choice.canceled || !choice.filePaths.length) return null
    const files: Attachment[] = []
    for (const path of new Set(choice.filePaths)) {
        check()
        files.push(await readAttachment(path, options.extensions))
    }
    return files
}
