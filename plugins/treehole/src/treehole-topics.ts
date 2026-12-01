import type {ForumPost} from '../../../src/shared/treehole'

const aliases: [string, RegExp][] = [
    ['求职面试', /面试|群面|无领导小组/], ['简历投递', /简历|网申/], ['实习招聘', /实习|校招|招聘|秋招|春招/],
    ['课程选择', /选课|退课|抢课|选修课/], ['考试复习', /考试|期末|复习|挂科/], ['绩点', /绩点|学分绩|\bgpa\b/i],
    ['考研', /考研|研招|复试/], ['论文写作', /论文|开题|答辩/], ['留学申请', /留学|申请季|托福|雅思/],
    ['宿舍维修', /报修|宿舍维修|寝室维修/], ['宿舍住宿', /宿舍|寝室|住宿/], ['快递取件', /快递|取件|驿站/],
    ['食堂餐饮', /食堂|餐厅|外卖/], ['二手交易', /二手|转卖|闲置|转让/], ['图书借阅', /借书|还书|借阅/],
    ['羽毛球', /羽毛球|高远球/], ['篮球', /篮球|投篮/], ['游泳', /游泳|蛙泳|自由泳/], ['跑步', /跑步|马拉松/],
    ['程序调试', /调试|报错|内存泄漏|单元测试/], ['校园网络', /校园网|校园网络|宿舍断网/],
]
const filler = new Set(('求助 提问 求问 请问 求教 请教 咨询 问题 求助帖 提问帖 生活 日常 分享 闲聊 聊天 杂谈 树洞 讨论 校园 ' +
    '大家 同学 有人 有没有 请教一下 想问 问问 一下 怎么 怎么办 如何 什么 可以 一个 这个 那个 哪个 哪些 ' +
    '今天 最近 感觉 知道 有点 真的 还是 一些 时候 帮忙 谢谢 推荐 有没有人 自己 你们 我们 比较 但是 因为 所以 ' +
    '没有 需要 已经 现在 一直 可能 很多 非常 这种 这样 觉得 有什么 请大家 想要 准备').split(' '))
const segmenter = new Intl.Segmenter('zh-CN', {granularity: 'word'})
const memo = new WeakMap<ForumPost, string[]>()

function concrete(term: string) {
    return term.length >= 2 && term.length <= 32 && /\p{L}/u.test(term) && !filler.has(term)
}

export function postTopics(post: ForumPost): string[] {
    const cached = memo.get(post)
    if (cached) return cached
    const raw = post.first?.text?.trim() ?? ''
    const body = /^已折叠[：:]|^该楼层已删除$/.test(raw) ? '' : (raw.length <= 560 ? raw : raw.slice(0, 420) + ' ' + raw.slice(-140))
    const features = new Set<string>()
    for (const [name, match] of aliases) if (match.test(body)) features.add(name)
    if (!features.size && body) {
        const counts = new Map<string, number>()
        for (const word of segmenter.segment(body.replace(/https?:\/\/\S+/gi, ' '))) {
            const term = word.segment.toLowerCase()
            if (word.isWordLike && concrete(term)) counts.set(term, (counts.get(term) ?? 0) + 1)
        }
        for (const [word] of [...counts].sort((a,b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, 3)) features.add(word)
    }
    const result = [...features].slice(0, 4)
    for (const rawTag of post.tags) {
        const tag = rawTag.trim().toLowerCase()
        if (!concrete(tag)) continue
        const label = aliases.find(([, match]) => match.test(tag))?.[0] ?? tag
        if (!result.includes(label)) result.push(label)
        if (result.length >= 6) break
    }
    memo.set(post, result)
    return result
}

export interface ClickHistory { recent: string[][]; older: number; mass: Map<string, number> }
export const emptyHistory = (): ClickHistory => ({recent: [], older: 0, mass: new Map()})
export function readHistory(json: string | null): ClickHistory {
    if (!json) return emptyHistory()
    const {recent, older, mass} = JSON.parse(json)
    if (!Array.isArray(recent) || recent.length > 15 || !recent.every(r => Array.isArray(r) && r.every(t => typeof t === 'string')) ||
        !Number.isSafeInteger(older) || older < 0 || !Array.isArray(mass) ||
        !mass.every(row => Array.isArray(row) && typeof row[0] === 'string' && Number.isFinite(row[1]) && row[1] >= 0)) return emptyHistory()
    return {recent, older, mass: new Map(mass)}
}

function addVote(mass: Map<string, number>, features: string[]) {
    for (const feature of features) mass.set(feature, (mass.get(feature) ?? 0) + 1 / features.length)
}

export function recordClick(history: ClickHistory, post: ForumPost) {
    history.recent.push(postTopics(post))
    if (history.recent.length > 15) {
        addVote(history.mass, history.recent.shift()!)
        history.older++
    }
}

export function clickBonus(history: ClickHistory, candidates: ForumPost[]) {
    const recent = new Map<string, number>()
    for (const features of history.recent) addVote(recent, features)
    const vocabulary = history.older ? 0 : new Set(candidates.flatMap(postTopics)).size
    const neutral = 1 / Math.max(1, vocabulary)
    return (post: ForumPost) => {
        let best = 0
        for (const feature of postTopics(post)) {
            const short = (recent.get(feature) ?? 0) / history.recent.length
            const long = history.older ? (history.mass.get(feature) ?? 0) / history.older : neutral
            best = Math.max(best, 0.5 * short + 0.5 * long)
        }
        return 0.4 * best
    }
}
