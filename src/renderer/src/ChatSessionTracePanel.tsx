import {useEffect, useRef, useState} from 'react'
import type {SessionTraceTurn} from '../../shared/chat'
import {TracePayload} from './TracePayload'
import {Icon} from './Icon'

const statusLabels = {running: '进行中', completed: '完成', failed: '失败', cancelled: '已停止'}

interface Payload {
    value?: unknown;
    loading?: boolean;
    error?: string
}

export function ChatSessionTracePanel({onClose}: { onClose: () => void }) {
    const [turns, setTurns] = useState<SessionTraceTurn[]>([])
    const [payloads, setPayloads] = useState<Partial<Record<string, Payload>>>({})
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(true)
    const [reload, setReload] = useState(0)
    const close = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        close.current?.focus()
    }, [])
    useEffect(() => {
        if (!window.fdunav?.host.chat) {
            setError('聊天服务未加载，请重启应用。');
            setLoading(false);
            return
        }
        let active = true
        setLoading(true);
        setError('');
        setPayloads({})
        void window.fdunav?.host.chat.sessionTrace().then(result => {
            if (!active) return
            if (result.ok) setTurns(result.data); else setError(result.error)
        }).catch(() => {
            if (active) setError('无法读取会话轨迹，请重试。')
        })
            .finally(() => {
                if (active) setLoading(false)
            })
        return () => {
            active = false
        }
    }, [reload])
    const key = (turnId: string, eventId: string) => `${turnId}:${eventId}`

    async function loadDetails(turnId: string, eventId: string) {
        const id = key(turnId, eventId)
        if (!window.fdunav?.host.chat || Object.hasOwn(payloads, id)) return
        setPayloads(current => ({...current, [id]: {loading: true}}))
        try {
            const result = await window.fdunav?.host.chat.traceEvent(turnId, eventId)
            setPayloads(current => ({
                ...current, [id]: result.ok
                    ? (result.data.details === undefined ? {error: '该步骤没有可显示的详情。'} : {value: result.data.details})
                    : {error: result.error}
            }))
        } catch {
            setPayloads(current => ({...current, [id]: {error: '无法读取详情，请重试。'}}))
        }
    }

    return <aside id="chat-session-trace" className="chat-trace" aria-label="会话轨迹" onKeyDown={event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            onClose()
        }
    }}>
        <header>
            <div><h2>会话轨迹</h2></div>
            <button type="button" ref={close} className="icon-button" title="关闭会话轨迹"
                    aria-label="关闭会话轨迹" onClick={onClose}><Icon name="close"/></button>
        </header>
        {error && <div role="alert"><p className="chat-error">{error}</p>
            <button type="button" className="secondary-button" onClick={() => {
                setReload(value => value + 1);
            }}>重试
            </button>
        </div>}
        {loading && <p role="status">正在读取…</p>}
        {!loading && !error && !turns.length && <p role="status">暂无执行记录。</p>}
        <ol className="trace-sessions">{turns.map((turn, index) => <li key={turn.turnId}>
            <details>
                <summary>
                    <span className="trace-session-index">{String(index + 1).padStart(2, '0')}</span>
                    <span className="trace-session-question">{turn.user}</span>
                    <small>{turn.events.length} 步</small>
                </summary>
                <ol className="trace-events">{turn.events.map((item, position) => <li key={item.id}
                                                                                      data-status={item.status}>
                    <div className="trace-step">
                        <span>{String(position + 1).padStart(2, '0')}</span><strong>{item.label}</strong>
                        <small>{statusLabels[item.status]}</small></div>
                    <p className="trace-time">
                        <time dateTime={item.at}>{new Date(item.at).toLocaleTimeString('zh-CN', {hour12: false})}</time>
                        {item.elapsedMs !== undefined && ` · ${(item.elapsedMs / 1000).toFixed(2)} 秒`}</p>
                    {item.hasDetails && <details onToggle={event => {
                        if (event.currentTarget.open) void loadDetails(turn.turnId, item.id)
                    }}>
                        <summary>参数与响应</summary>
                        {(() => {
                            const payload = payloads[key(turn.turnId, item.id)]
                            if (!payload) return null
                            if (payload.loading) return <p role="status">正在读取…</p>
                            if (payload.error) return <p className="chat-error">{payload.error}</p>
                            return <TracePayload value={payload.value}
                                                 filename={`fdunav-trace-${turn.turnId}-${item.id}.json`}/>
                        })()}
                    </details>}
                </li>)}</ol>
            </details>
        </li>)}</ol>
    </aside>
}
