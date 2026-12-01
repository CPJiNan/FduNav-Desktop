import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {rankPosts, loadFeedBatch} from '../plugins/treehole/src/treehole-recommendations.ts'

const require = createRequire(import.meta.url)
const cache = join(mkdtempSync(join(tmpdir(), 'fdunav-body-')), 'test.sqlite')
const worker = new Worker(resolve('plugins/treehole/resources/treehole-encoder/encoder.cjs'), {workerData: {cache, runtime: require.resolve('onnxruntime-node')}})
let seq = 0
async function call(payload) {
    const response = once(worker, 'message')
    worker.postMessage({id: ++seq, owner: 'fixture', ...payload})
    const [r] = await response
    assert(!r.error, r.error)
    return r
}
const fixtures = [
    ['求职','明天第一次面试，简历里的实习应该怎么介绍？','校招投了十份简历，怎么准备无领导小组讨论？','收到了公司的录用通知，谈薪有什么技巧？','面试官问我职业规划，该怎么回答？'],
    ['游泳','换气总是呛水，自由泳怎么练？','蛙泳蹬腿后滑行几秒合适？','泳镜起雾以后看不清池壁怎么办？','深水区踩水有什么省力办法？'],
    ['书法','临帖时横画总是写歪，有什么练习方法？','毛笔写楷书用狼毫还是兼毫？','宣纸上写字容易洇墨，怎么控制？','想练行书，先从哪本字帖入手？'],
    ['陶艺','拉坯时碗壁总是一边厚一边薄。','烧窑后釉面出现裂纹，温度怎么调？','刚做好的陶杯要阴干几天才能烧？','捏陶土时怎么把杯把牢牢粘上？'],
    ['天文','今晚哪里适合看流星雨？','望远镜怎么看木星的卫星？','春季星空如何找到北斗七星？','想观测月球环形山，该买多大口径？'],
    ['园艺','阳台的薄荷该换盆了吗？','多肉叶片发软，可能浇水太多。','番茄苗开花后怎么人工授粉？','扦插的枝条一直不生根怎么办？'],
    ['合唱','女高音排练时怎么与低声部保持和谐？','四部和声练习怎么抓准起音？','唱诗班换气应该在哪个乐句？','指挥收拍的时候所有声部怎样整齐收音？'],
    ['围棋','白棋这块只剩一只眼，还有活路吗？','收官时先手和后手怎么判断？','棋谱中这个定式为何不能脱先？','打劫时劫材不够该怎么办？'],
    ['烘焙','做戚风蛋糕出炉总是塌陷。','面包发酵过头还能补救吗？','烤可颂时黄油从底部漏出来了。','曲奇挤花后放烤箱为什么摊开？'],
    ['编程','递归调用栈太深怎么改成循环？','写单元测试时如何模拟数据库？','程序有内存泄漏怎么定位？','哈希表扩容后查找复杂度怎么算？'],
    ['羽毛球','反手高远球总是打不出底线。','想练网前搓球，该怎么握拍？','双打接发后怎么轮转防守？','杀球时手腕发力和转体怎么配合？'],
    ['话剧','舞台排演时台词和走位总是错开。','排戏时怎么表现角色心里的矛盾？','第一次剧本围读该做什么准备？','谢幕之后导演带演员复盘演出。'],
    ['地质','野外怎么区分砂岩和石灰岩？','岩层褶皱的产状要怎么测？','这块矿物的条痕颜色很特别。','地层剖面如何判断早晚沉积顺序？'],
    ['骑行','公路车长途爬坡怎么选齿比？','单车链条掉了要怎么装回去？','环湖骑车的路线哪里有补给？','骑了一天后坐垫高度需要调整吗？'],
    ['辩论','反方一辩怎样拆解对手的定义？','准备自由辩时该怎么分配时间？','质询环节对面一直绕开论点怎么办？','四辩结辩怎样总结交锋焦点？'],
    ['木工','做榫卯时榫头松了怎么修？','刨木板时怎样不逆纹起刺？','手工锯直线时锯条总是跑偏。','做木柜前该怎样测量板材含水率？']
]
const now = Date.UTC(2026,10,28,12), created = new Date(now - 21600000).toISOString()
const kinds = ['正确','单个泛标签','无标签','错误']
const data = []
for (const [topicIndex,[topic,...bodies]] of fixtures.entries()) {
    for (const [bodyIndex,body] of bodies.entries()) {
        for (const [kind,tags] of [[topic],['生活'],[],[fixtures[(topicIndex+1)%16][0]]].entries()) {
            // A permutation prevents topic order from deciding score ties.
            const id = (data.length * 101 + 13) % 256 + 1
            data.push({id,topic,body,kind,bodyIndex,tags,views:150,replies:12,created,first:{id,text:body},last:null})
        }
    }
}
const fields = ({id,body,tags}) => ({id,body,tags})
async function compare() {
    const aggregate = Array.from({length:5},()=>[0,0])
    for (const [topic] of fixtures) {
        const profile = {tags:[topic],excluded:[]}
        const old = await call({tags:[...fixtures.map(x=>x[0]),'生活'],interests:[topic]})
        const neighbors = new Map(old.related)
        const oldScores = new Map(data.map(p=>[p.id,p.tags.includes(topic)?0.55:Math.max(0,...p.tags.map(t=>0.30*(neighbors.get(t)??0)))]))
        const scores = new Map()
        for (let i=0;i<data.length;i+=32) {
            const {result}=await call({posts:data.slice(i,i+32).map(fields),interests:[topic]})
            for(const [id,s] of result.scores) scores.set(id,s)
        }
        assert.equal(scores.size,256)
        if(topic==='求职') {
            for(let k=0;k<4;k++) {
                const match=data.find(p=>p.topic===topic && p.bodyIndex===0 && p.kind===k)
                const other=data.find(p=>p.topic==='陶艺' && p.bodyIndex===0 && p.kind===k)
                assert(scores.get(match.id)>scores.get(other.id))
                assert(scores.get(match.id)>0)
            }
            const post=fields(data[0])
            const {result}=await call({posts:[post,{...post,id:9001,tags:[...post.tags,...post.tags]}],interests:[topic]})
            assert.equal(result.scores[0][1],result.scores[1][1])
        }
        for(const [k,total] of aggregate.entries()) {
            const pool=k===4?data:data.filter(p=>p.kind===k)
            for(const [version,bonuses] of [oldScores,scores].entries()) {
                total[version]+=rankPosts(pool,profile,now,bonuses).slice(0,10).filter(p=>p.topic===topic).length
            }
        }
    }
    return Object.fromEntries(aggregate.map((v,i)=>[kinds[i]??'混合',v.map(hits=>100*hits/160)]))
}

async function performanceTest() {
    const rows=Array.from({length:1000},(_,i)=>({...data[i%256],id:i+1,body:data[i%256].body+' 校园案例编号 '+i}))
    let runs=0
    async function bench(interest, edit=false) {
        const times=[], start=performance.now();let count=0
        for(let i=0;i<rows.length;i+=30) {
            const sample=rows.slice(i,i+30).map(p=>fields(edit?{...p,views:999,replies:99,tags:['校园']}:p))
            const t=performance.now()
            const {result}=await call({posts:sample,interests:[interest]})
            assert.equal(result.uniqueBodies,sample.length)
            assert.equal(result.cachedBodies+result.bodyRuns,sample.length)
            times.push(performance.now()-t);count+=result.bodyRuns
            assert.equal(result.scores.length,sample.length)
        }
        const first=times.shift()
        times.sort((a,b)=>a-b)
        runs+=count
        return {bodyRuns:count,firstBatchMs:+first.toFixed(1),laterBatchMedianMs:+times[Math.floor(times.length/2)].toFixed(1),totalMs:Math.round(performance.now()-start)}
    }
    const cold=await bench('求职'),warm=await bench('求职'),changed=await bench('摄影',true)
    assert.equal(cold.bodyRuns,1000);assert.equal(warm.bodyRuns,0);assert.equal(changed.bodyRuns,0)
    const fresh=rows.slice(0,80).map((p,i)=>({...fields(p),body:'另一批测试 '+i,tags:i<70?['甲','乙']:[]}))
    const {result}=await call({posts:[...rows.slice(0,10).map(fields),...fresh.map(p=>({...p,id:p.id+1000}))],interests:['求职']})
    assert.equal(result.bodyRuns,30);assert.equal(result.scores.length,40);assert.equal(result.scores.filter(([id])=>id>=1071).length,6)
    return {cold,warm,changed}
}
try {console.log(JSON.stringify({precisionAt10Percent:await compare(),workerTiming:await performanceTest()},null,2))}
finally {await worker.terminate()}
