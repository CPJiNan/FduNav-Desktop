const {parentPort, workerData} = require('node:worker_threads')
const {DatabaseSync} = require('node:sqlite')
const {createHash} = require('node:crypto')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const ort = require(workerData.runtime)
const db = new DatabaseSync(workerData.cache)
db.exec('CREATE TABLE IF NOT EXISTS forum_tag_bge_v1 (owner TEXT, tag TEXT, vector BLOB NOT NULL, PRIMARY KEY(owner, tag))')
const readTags = db.prepare('SELECT tag, vector FROM forum_tag_bge_v1 WHERE owner=?')
const saveTag = db.prepare('INSERT OR IGNORE INTO forum_tag_bge_v1 VALUES (?, ?, ?)')
let loadedOwner
const library = new Map()
const words = readFileSync(join(__dirname, 'vocab.txt'), 'utf8').trimEnd().split(/\r?\n/)
const vocab = new Map(words.map((word, i) => [word, i]))
let model

// BERT uncased basic tokenization and greedy WordPiece; reserve room for CLS and SEP.
function tokenize(text) {
    const ids = []
    const tokens = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
        .match(/\p{Script=Han}|[\p{P}\p{S}]|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []
    for (const token of tokens) {
        if (token.length > 100) { ids.push(vocab.get('[UNK]')); continue }
        let start = 0
        const pieces = []
        while (start < token.length) {
            let end = token.length
            let id
            while (end > start) {
                id = vocab.get((start ? '##' : '') + token.slice(start, end))
                if (id !== undefined) break
                end--
            }
            if (id === undefined) { pieces.splice(0, pieces.length, vocab.get('[UNK]')); break }
            pieces.push(id)
            start = end
        }
        ids.push(...pieces)
    }
    const kept = ids.length <= 126 ? ids : [...ids.slice(0, 96), ...ids.slice(-30)]
    return [vocab.get('[CLS]'), ...kept, vocab.get('[SEP]')]
}

async function encode(tokens) {
    model ??= await ort.InferenceSession.create(join(__dirname, 'model.onnx'), {
        executionProviders: ['cpu'], intraOpNumThreads: 1, interOpNumThreads: 1
    })
    const ids = BigInt64Array.from(tokens, BigInt)
    const tensor = data => new ort.Tensor('int64', data, [1, ids.length])
    const output = await model.run({input_ids: tensor(ids), attention_mask: tensor(new BigInt64Array(ids.length).fill(1n)),
        token_type_ids: tensor(new BigInt64Array(ids.length))})
    const hidden = output.last_hidden_state
    const cls = hidden.data.slice(0, hidden.dims[2])
    const norm = Math.hypot(...cls) || 1
    return cls.map(value => value / norm)
}

const version = 'bge-zh-small-v1.5-q8-cls-head96-tail30-v1'
db.exec('CREATE TABLE IF NOT EXISTS forum_body (owner TEXT, version TEXT, fingerprint TEXT, vector BLOB NOT NULL, PRIMARY KEY(owner,version,fingerprint)); CREATE TABLE IF NOT EXISTS forum_body_batches (owner TEXT, version TEXT, fingerprint TEXT, PRIMARY KEY(owner,version,fingerprint))')
const getBody = db.prepare('SELECT vector FROM forum_body WHERE owner=? AND version=? AND fingerprint=?')
const putBody = db.prepare('INSERT OR IGNORE INTO forum_body VALUES (?,?,?,?)')
const getBatch = db.prepare('SELECT 1 FROM forum_body_batches WHERE owner=? AND version=? AND fingerprint=?')
const putBatch = db.prepare('INSERT OR IGNORE INTO forum_body_batches VALUES (?,?,?)')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

async function tagVector(owner, tag) {
    if (!library.has(tag)) {
        const v = await encode(tokenize(tag))
        saveTag.run(owner, tag, Buffer.from(v.buffer))
        library.set(tag, v)
    }
    return library.get(tag)
}

function unit(v) {
    const norm = Math.hypot(...v) || 1
    return v.map(n => n / norm)
}

async function scoreCandidates(owner, posts, interests) {
    const bodies = new Map()
    let cachedBodies = 0
    const rows = posts.map(post => {
        const tokens = tokenize(post.body)
        const key = tokens.length > 2 ? digest(Buffer.from(Uint32Array.from(tokens).buffer)) : null
        if (key && !bodies.has(key)) {
            const hit = getBody.get(owner, version, key)
            if (hit) cachedBodies++
            bodies.set(key, {tokens, vector: hit ? new Float32Array(Uint8Array.from(hit.vector).buffer) : null})
        }
        return {...post, key, tags: [...new Set(post.tags)]}
    })
    const batchKey = digest([...bodies.keys()].sort().join(''))
    let bodyRuns = 0
    if (!getBatch.get(owner, version, batchKey)) {
        const sparse = [...new Set(rows.filter(p => p.tags.length <= 1 && p.key && !bodies.get(p.key).vector).map(p => p.key))].slice(0, 6)
        for (const key of new Set([...sparse, ...bodies.keys()])) {
            const body = bodies.get(key)
            if (body.vector) continue
            body.vector = await encode(body.tokens)
            putBody.run(owner, version, key, Buffer.from(body.vector.buffer))
            if (++bodyRuns >= 30) break
        }
        putBatch.run(owner, version, batchKey)
    }
    const anchors = []
    for (const tag of interests) anchors.push(await tagVector(owner, tag))
    const scores = []
    for (const row of rows) {
        const body = row.key && bodies.get(row.key).vector
        if (row.key && !body) continue
        let vector = body
        if (row.tags.length) {
            const sum = new Float32Array(512)
            for (const tag of row.tags) {
                const t = await tagVector(owner, tag)
                for (let i = 0; i < sum.length; i++) sum[i] += t[i]
            }
            const tags = unit(sum)
            vector = body ? unit(body.map((v, i) => 0.85 * v + 0.15 * tags[i])) : tags
        }
        if (!vector) continue
        let best = 0
        for (const anchor of anchors) {
            let dot = 0
            for (let i = 0; i < vector.length; i++) dot += anchor[i] * vector[i]
            best = Math.max(best, dot)
        }
        scores.push([row.id, 0.55 * Math.max(0, Math.min(1, (best - 0.40) / 0.40))])
    }
    return {scores, bodyRuns, cachedBodies, uniqueBodies: bodies.size}
}

let queue = Promise.resolve()
parentPort.on('message', ({owner, tags, interests, posts, id, shutdown}) => {
    if (shutdown) {
        queue = queue.then(async () => {await model?.release();db.close();parentPort.close()})
        return
    }
    queue = queue.then(async () => {
        if (loadedOwner !== owner) {
            library.clear()
            for (const {tag, vector} of readTags.all(owner)) library.set(tag, new Float32Array(Uint8Array.from(vector).buffer))
            loadedOwner = owner
        }
        if (posts) {
            parentPort.postMessage({id, result: await scoreCandidates(owner, posts, interests)})
            return
        }
        for (const tag of new Set([...interests, ...tags])) await tagVector(owner, tag)
        const selected = new Set(interests)
        const related = new Map()
        for (const interest of selected) {
            const anchor = library.get(interest)
            const nearest = []
            for (const [tag, vector] of library) {
                if (selected.has(tag)) continue
                let dot = 0
                for (let i = 0; i < anchor.length; i++) dot += anchor[i] * vector[i]
                if (dot < 0.45 || (nearest.length === 5 && dot <= nearest[4].dot)) continue
                nearest.push({tag, dot})
                nearest.sort((a, b) => b.dot - a.dot)
                if (nearest.length > 5) nearest.pop()
            }
            for (const {tag, dot} of nearest) related.set(tag, Math.max(related.get(tag) ?? 0, Math.min(1, dot)))
        }
        parentPort.postMessage({id, related: [...related]})
    }).catch(error => parentPort.postMessage({id, error: '本地语义计算失败：' + error.message}))
})
