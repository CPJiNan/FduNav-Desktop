import type {ForumCandidate, ForumSemanticResult} from '../shared/treehole'
import {app} from 'electron'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {Worker} from 'node:worker_threads'
import {requirePluginAsset, onPluginAssetsChanged} from './plugin-assets.ts'

let worker: Worker | undefined
let sequence = 0
const requests = new Map<number, {resolve: (value: unknown) => void; reject: (error: Error) => void}>()
onPluginAssetsChanged(async () => {
    const instance = worker
    worker = undefined
    for (const pending of requests.values()) pending.reject(new Error('树洞插件状态已变化，请刷新。'))
    requests.clear()
    if (instance) await new Promise<void>(resolve => {
        instance.once('exit',()=>resolve())
        instance.postMessage({shutdown:true})
    })
})

export function relatedTreeholeTags(owner: string, tags: string[], interests: string[]): Promise<[string, number][]> {
    if (![tags, interests].every(list => Array.isArray(list) && list.length <= 512 && list.every(t => typeof t === 'string' && t.length > 0 && t.length <= 128))) {
        throw new Error('无效的树洞向量请求。')
    }
    return request<[string, number][]>({owner, tags, interests})
}

export function scoreTreeholePosts(owner: string, posts: ForumCandidate[], interests: string[]) {
    const validTags = (tags: string[]) => Array.isArray(tags) && tags.length <= 512 &&
        tags.every(tag => typeof tag === 'string' && tag.length > 0 && tag.length <= 128)
    if (!validTags(interests) || !Array.isArray(posts) || posts.length > 256 ||
        posts.some(p => !p || !Number.isSafeInteger(p.id) || typeof p.body !== 'string' ||
            p.body.length > 200_000 || !validTags(p.tags))) throw new Error('无效的树洞帖子评分请求。')
    return request<ForumSemanticResult>({owner, posts, interests})
}

async function request<T>(payload: object): Promise<T> {
    const encoder = await requirePluginAsset('local.fdunav.treehole','treehole-encoder/encoder.cjs')
    if (!worker) {
        const instance = new Worker(encoder, {workerData: {
            runtime: createRequire(join(app.getAppPath(), 'package.json')).resolve('onnxruntime-node').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'),
            cache: join(app.getPath('userData'), 'treehole-vectors.sqlite')
        }})
        worker = instance
        instance.on('message', ({id, related, result, error}) => {
            const request = requests.get(id)
            requests.delete(id)
            if (error) request?.reject(new Error(error))
            else request?.resolve(result ?? related)
        })
        function stop(reason: string) {
            if (worker !== instance) return
            worker = undefined
            for (const request of requests.values()) request.reject(new Error(reason))
            requests.clear()
        }
        instance.on('error', error => stop('评分线程启动或运行失败：' + (error instanceof Error ? error.message : String(error))))
        instance.on('exit', code => stop('评分线程退出，退出码 ' + code))
        instance.unref()
    }
    const id = ++sequence
    return new Promise((resolve, reject) => {
        requests.set(id, {resolve: value => resolve(value as T), reject})
        worker!.postMessage({...payload, id})
    })
}
