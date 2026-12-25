import {useEffect, useState} from 'react'
import type {UsageSummary} from '../../shared/chat'

export function UsagePanel({active}: { active: boolean }) {
    const [usage, setUsage] = useState<UsageSummary | null>(null)
    const [error, setError] = useState('')
    const [retry, setRetry] = useState(0)
    useEffect(() => {
        if (!active) return
        if (!window.fdunav?.host.chat) {
            setError('聊天用量服务未加载，请重启应用。');
            return
        }
        let current = true
        setError('')
        void window.fdunav?.host.chat.usage().then(result => {
            if (!current) return
            if (result.ok) setUsage(result.data); else setError(result.error)
        }).catch(() => {
            if (current) setError('无法读取用量。')
        })
        return () => {
            current = false
        }
    }, [active, retry])
    return <section className="agent-settings" aria-label="用量"><h3>用量</h3>
        {usage ? <div
            className="usage-grid">{([['今日', usage.today], ['本月', usage.month]] as const).map(([label, totals]) =>
            <div key={label}>
                <h4>{label}</h4>
                <p>{(totals.promptTokens + totals.completionTokens).toLocaleString()} 已报告 token</p>
                <small>输入 {totals.promptTokens.toLocaleString()} ·
                    输出 {totals.completionTokens.toLocaleString()}</small>
                <p>{totals.requests} 条请求记录 · {(totals.elapsedMs / 1000).toFixed(1)} 秒</p>
                {!!totals.missingUsage && <small>{totals.missingUsage} 条未返回完整用量，实际总量未知</small>}
            </div>)}</div> : !error && <p role="status">正在读取用量…</p>}
        {error && <p className="chat-error" role="alert">{error}</p>}
        <button type="button" className="secondary-button" onClick={() => {
            setRetry(value => value + 1);
        }}>刷新用量
        </button>
    </section>
}
