import {dialog, type BrowserWindow} from 'electron'
import {openAsBlob} from 'node:fs'
import {lstat} from 'node:fs/promises'
import {basename, extname} from 'node:path'

export class FileSelectionError extends Error {}

async function readAttachment(path: string, extensions: unknown) {
    const name = basename(path)
    if (/[\p{Cc}\p{Cf}]/u.test(name) || !(await lstat(path)).isFile()) throw new FileSelectionError('无效的附件')
    if (Array.isArray(extensions) && extensions.length && !extensions.some((item: unknown) =>
        typeof item === 'string' && item.toLowerCase() === extname(name).slice(1).toLowerCase())) {
        throw new FileSelectionError('文件扩展名不符合要求')
    }
    const blob = await openAsBlob(path, {type: 'application/octet-stream'})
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
