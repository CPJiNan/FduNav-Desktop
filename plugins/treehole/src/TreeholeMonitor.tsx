import {useEffect, useMemo, useState, useSyncExternalStore} from 'react'
import type {TreeholeBuffer} from './treehole-buffer'
import {countPostTags, topTags, type FeedCursor, type ForumPreferences, type TagSample} from './treehole-recommendations'
import {Icon} from '../../../src/renderer/src/Icon'

export function TreeholeMonitor({buffer, recommended, profile, cursor, seen}: {
    buffer: TreeholeBuffer; recommended: boolean; profile: ForumPreferences; cursor: FeedCursor | null; seen: ReadonlySet<number>
}) {
    const monitor = useSyncExternalStore(buffer.subscribe, buffer.snapshot)
    const {status, error, inference, candidates, batches} = monitor
    const [forecast, setForecast] = useState(true)
    const [upcoming, setUpcoming] = useState<TagSample | null>(null)
    useEffect(() => {
        if (!recommended || !forecast || !cursor) { setUpcoming(null); return }
        const controller = new AbortController()
        void buffer.preview(cursor, profile, seen, controller.signal).then(posts => {
            if (!controller.signal.aborted) setUpcoming(countPostTags(posts))
        }).catch(() => { if (!controller.signal.aborted) setUpcoming(null) })
        return () => controller.abort()
    }, [buffer, recommended, forecast, cursor, profile, seen, monitor])
    const sample = useMemo(() => topTags(forecast ? (cursor && upcoming ? [upcoming] : []) : batches.map(b => b.tags)),
        [forecast, cursor, upcoming, batches])
    const last = batches.at(-1)
    const state = !profile.tags.length ? '未选兴趣' : {idle: '等待候选', scoring: '评分中', ready: '评分完成', error: '评分失败'}[status]
    return <section className="hole-monitor" aria-label="推荐仪表盘">
        <h2><Icon name="dashboard"/>推荐仪表盘</h2>
        {!recommended ? <p>当前按发布时间排序。</p> : <>
            <h3>推荐主题 Top 10</h3>
            <div className="hole-tag-window" role="group" aria-label="主题统计范围">
                <button aria-pressed={forecast} onClick={() => setForecast(true)}>下批预估</button>
                <button aria-pressed={!forecast} onClick={() => setForecast(false)}>近期送出</button>
            </div>
            <p className="hole-tag-sample">{forecast ? '下批候选' : '近 ' + batches.length + ' 批'} · {sample.total} 篇 · 未识别主题 {sample.untagged} 篇</p>
            {sample.rows.length ? <ol className="hole-tag-ranking" aria-label="主题推荐频率">
                {sample.rows.map(([tag, count]) => {
                    const percent = count / sample.total * 100
                    return <li key={tag}>
                        <span className="hole-rank-tag" title={tag}>{tag}</span>
                        <span>{count} 篇 · {+percent.toFixed(1)}%</span>
                        <span className="hole-frequency-track" aria-hidden="true"><i style={{width: percent + '%'}}/></span>
                    </li>
                })}
            </ol> : <p>{sample.total ? '本组尚未识别出具体主题' : forecast ? '暂无已就绪的候选帖' : '暂无推荐记录'}</p>}
            <h3>点击偏好</h3>
            <dl>
                <dt>近期 · 50%</dt><dd>{buffer.history.recent.length} / 15 次</dd>
                <dt>历史 · 50%</dt><dd>{buffer.history.older ? buffer.history.older + ' 次' : '均匀分配'}</dd>
            </dl>
            <h3>本地语义模型 <span data-state={status}>{state}</span></h3>
            {status === 'error' && <p role="alert" style={{overflowWrap: 'anywhere'}}>{error}</p>}
            <dl>
                <dt>送评候选</dt><dd>{candidates}</dd>
                <dt>已评分帖子</dt><dd>{inference?.scored ?? '—'}</dd>
                <dt title="本批唯一正文中，已有本地向量的数量">正文缓存命中</dt><dd>{inference ? inference.hits + ' / ' + inference.bodies : '—'}</dd>
                <dt>新增正文推理</dt><dd>{inference?.runs ?? '—'}</dd>
                <dt>评分往返</dt><dd>{inference ? inference.ms + ' ms' : '—'}</dd>
            </dl>
            <h3>最近一次推荐</h3>
            <dl>
                <dt>排序候选</dt><dd>{last?.candidates ?? '—'}</dd>
                <dt>送出帖子</dt><dd>{last?.delivered ?? '—'}</dd>
                <dt>搜索送出</dt><dd>{last?.fromSearch ?? '—'}</dd>
                <dt>话题换位</dt><dd>{last?.diversified ?? '—'}</dd>
                <dt>取帖与排序</dt><dd>{last ? last.elapsedMs + ' ms' : '—'}</dd>
            </dl>
            <h3>送出时的语义覆盖率</h3>
            {batches.length ? <>
                <div className="hole-coverage" role="img" aria-label={'由旧到新，各批已评分数与送出数：' + batches.map(b => b.scored + '/' + b.delivered).join('，')}>
                    {batches.map((batch, i) => <div key={i} title={'已评分 ' + batch.scored + ' / 送出 ' + batch.delivered}>
                        <i style={{height: (batch.delivered ? batch.scored / batch.delivered * 100 : 0) + '%'}}/>
                    </div>)}
                </div>
                <div className="hole-chart-axis"><span>近 {batches.length} 批</span><span>本批 {last!.scored}/{last!.delivered}</span></div>
            </> : <p>等待首批推荐</p>}
        </>}
    </section>
}
