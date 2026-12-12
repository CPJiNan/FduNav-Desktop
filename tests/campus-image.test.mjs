import assert from 'node:assert/strict'
import {after, test} from 'node:test'
import {createServer} from 'vite'

const vite = await createServer({
    configFile: false,
    server: {middlewareMode: true, hmr: false, watch: null},
    optimizeDeps: {noDiscovery: true},
})
after(() => vite.close())
const {CampusResearchService} = await vite.ssrLoadModule('/src/main/campus-research.ts')

// The same 1x1 pixel encoded in each format, independent of the URL suffix.
const samples = {
    png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVR4nGNgKE8DAAFY' +
        'AN54eKUiAAAAAElFTkSuQmCC',
    jpeg: '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/' +
        '2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAAR' +
        'CAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAA' +
        'AAAAAAAAAAAABAf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCAAOT1/9k=',
    gif: 'R0lGODlhAQABAIAAAExpcQB3ZiH5BAUAAAAALAAAAAABAAEAAAICTAEAOw==',
    webp: 'UklGRjgAAABXRUJQVlA4ICwAAABwAQCdASoBAAEAAUAmJaACdAFAAAD+8U2sCStWbp/9Tj//rK//+ZX+ykAAAA==',
    avif: 'AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAANZtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAA' +
        'AAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAD6AAEAAAAAAAAAGwAAACNpaW5mAAAAAAABAAAAFWluZmUC' +
        'AAAAAAEAAGF2MDEAAAAAVmlwcnAAAAA4aXBjbwAAAAxhdjFDgSACAAAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAA' +
        'AwgICAAAABZpcG1hAAAAAAAAAAEAAQOBAgMAAAAjbWRhdBIACgc4AAYQENBpMg4YAAAAQACwE3CWXF/98A==',
}
const url = 'https://image.fduhole.com/photo.png'
const invalid = {code: 'campus_invalid_response', status: 502, message: '树洞图片类型无法识别。'}

function read(body, type, {src = url, status = 200, headers = {}} = {}) {
    const auth = {getForum: async () => new Response(body, {status, headers: {'Content-Type': type, ...headers}})}
    return new CampusResearchService(auth, () => ({timeoutMs: 1000})).image('test', src)
}

for (const [format, base64] of Object.entries(samples)) {
    const bytes = Buffer.from(base64, 'base64')
    for (const type of ['image/' + format, 'TEXT/PLAIN ; charset=utf-8', 'application/octet-stream']) {
        test(`${format} returned as ${type}`, async () => {
            assert.equal(await read(bytes, type), `data:image/${format};base64,${base64}`)
        })
    }
    test(`reject incomplete ${format}`, async () => {
        await assert.rejects(read(bytes.subarray(0, 12), 'text/plain'), invalid)
        await assert.rejects(read(bytes.subarray(0, -1), 'application/octet-stream'), invalid)
    })
}

test('accept lossless and extended WebP, but not an empty extended header', async () => {
    const lossless = 'UklGRhwAAABXRUJQVlA4TBAAAAAvAAAAAAfQu6hZ/wMR0f8A'
    const alpha = 'UklGRlQAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAgFZQOCAsAAAAcAEAnQEqAQABAAFAJiWgAnQBQAAA/vFNrAkrVm6f/U4//6yv//mV/spAAAA='
    for (const base64 of [lossless, alpha]) {
        assert.equal(await read(Buffer.from(base64, 'base64'), 'text/plain'), 'data:image/webp;base64,' + base64)
    }
    const header = Buffer.from(alpha, 'base64').subarray(0, 30)
    header.writeUInt32LE(header.length - 8, 4)
    await assert.rejects(read(header, 'text/plain'), invalid)
})

test('check AVIF brands and reject invalid box lengths', async () => {
    const bytes = Buffer.from(samples.avif, 'base64')
    bytes.write('mif1', 8)
    assert.equal(await read(bytes, 'text/plain'), 'data:image/avif;base64,' + bytes.toString('base64'))
    bytes.write('mif1', 20)
    await assert.rejects(read(bytes, 'text/plain'), invalid)
    bytes.write('avis', 8)
    bytes.writeUInt32BE(7, bytes.readUInt32BE(0))
    await assert.rejects(read(bytes, 'text/plain'), invalid)
})

test('do not infer a type from the URL, markup or plain text', async () => {
    for (const body of ['', 'not an image', '<html>Error</html>', '<svg xmlns="http://www.w3.org/2000/svg"/>']) {
        await assert.rejects(read(body, 'text/plain'), invalid)
        await assert.rejects(read(body, 'application/octet-stream'), invalid)
    }
    assert.match(await read('<svg/>', 'image/svg+xml'), /^data:image\/svg\+xml;base64,/)
})

test('only recover the two known response types on the image host', async () => {
    const bytes = Buffer.from(samples.png, 'base64')
    for (const type of ['text/plain', 'application/octet-stream']) {
        await assert.rejects(read(bytes, type, {src: 'https://static.fduhole.com/photo.png'}), invalid)
    }
    await assert.rejects(read(bytes, 'text/html'), invalid)
    await assert.rejects(read(bytes, 'text/plain', {status: 503}), {code: 'campus_upstream_error'})
    for (const src of ['http://image.fduhole.com/a', 'https://image.fduhole.com:8443/a', 'https://example.org/a']) {
        await assert.rejects(read(bytes, 'text/plain', {src}), {code: 'invalid_args'})
    }
})

test('enforce both declared and streamed size limits before inferring the type', async () => {
    const tooLarge = {...invalid, message: '树洞图片过大。'}
    const limit = 8 * 1024 * 1024
    const headers = {'Content-Length': String(limit + 1)}
    await assert.rejects(read(Buffer.from(samples.jpeg, 'base64'), 'text/plain', {headers}), tooLarge)
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(limit))
            controller.enqueue(new Uint8Array(1))
            controller.close()
        },
    })
    await assert.rejects(read(stream, 'application/octet-stream'), tooLarge)
})
