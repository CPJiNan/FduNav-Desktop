export function detectFileType(data: Buffer) {
    if (data.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
    if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png'
    if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg'
    if (/^GIF8[79]a/.test(data.subarray(0, 6).toString())) return 'image/gif'
    if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
    if (data.subarray(0, 2).toString() === 'BM') return 'image/bmp'
    if (/^ftyp(?:avif|avis)$/.test(data.subarray(4, 12).toString())) return 'image/avif'
    return undefined
}
