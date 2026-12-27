import {CampusEmpty, CampusIcon} from './CampusIcon'
import {navigate} from './motion'
import {useEffect, useRef, useState} from 'react'
import Markdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import type {Notice, NoticeDetail, NoticeList, NoticeRelevance, NoticeSummary} from '../../shared/notices'
import {Icon} from './Icon'
import {NoticeBody} from './NoticeBody'
import {NoticeRelevanceMenu} from './NoticeRelevanceMenu'
import {NoticeReadDialog} from './NoticeReadDialog'
import './styles/notices.css'

function relevanceText(relevance: NoticeRelevance | null | undefined) {
    return relevance === 'related' ? '[@与我有关]' : relevance === 'maybe' ? '[@可能有关]' : ''
}

export function NoticesPage({onLogin, noticeToOpen, onNoticeOpened}: {
    onLogin: () => void; noticeToOpen?: Notice | null; onNoticeOpened?: () => void
}) {
    const [list, setList] = useState<NoticeList>({items: [], updatedAt: null, sources: []})
    const [loading, setLoading] = useState(!!window.fdunav?.host.notices)
    const [error, setError] = useState('')
    const [readError, setReadError] = useState('')
    const [readCandidates, setReadCandidates] = useState<Notice[] | null>(null)
    const [markingRead, setMarkingRead] = useState(false)
    const [batchReadError, setBatchReadError] = useState('')
    const [readStatus, setReadStatus] = useState('')
    const readNotices = useRef(new Set<string>())
    const mounted = useRef(true)
    const [selected, setSelected] = useState<Notice | null>(null)
    const [detail, setDetail] = useState<NoticeDetail | null>(null)
    const [detailError, setDetailError] = useState('')
    const [detailLoading, setDetailLoading] = useState(false)
    const [summary, setSummary] = useState<NoticeSummary | null>(null)
    const [summaryLoading, setSummaryLoading] = useState(false)
    const [summaryError, setSummaryError] = useState('')
    const [summaryOpen, setSummaryOpen] = useState(false)
    const relevanceChoices = useRef(new Map<string, NoticeRelevance | null>())
    const [unreadOnly, setUnreadOnly] = useState(false)
    const [query, setQuery] = useState('')
    const [sourceId, setSourceId] = useState('')
    const [fromDate, setFromDate] = useState('')
    const [toDate, setToDate] = useState('')
    const [filterOpen, setFilterOpen] = useState(false)
    const [dismissedSourceErrors, setDismissedSourceErrors] = useState<string[]>([])
    const [multiSelect, setMultiSelect] = useState(false)
    const [checked, setChecked] = useState<string[]>([])
    const [enqueueing, setEnqueueing] = useState(false)
    const noticeKey = (notice: Notice) => JSON.stringify([notice.sourceId, notice.url])
    const effectiveRelevance = (notice: Notice, predicted: NoticeRelevance | null | undefined) =>
        relevanceChoices.current.has(noticeKey(notice)) ? relevanceChoices.current.get(noticeKey(notice)) : predicted
    const listVersion = useRef(0)
    const summaryRequest = useRef(0)
    const detailScroll = useRef<HTMLDivElement>(null)
    const api = window.fdunav?.host.notices

    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    useEffect(() => {
        if (!selected || !api || selected.read) return
        const key = noticeKey(selected)
        if (readNotices.current.has(key)) return
        readNotices.current.add(key)
        setReadError('')
        setList(current => ({...current}))
        void api.markRead({sourceId: selected.sourceId, url: selected.url}).then(result => {
            if (!result.ok) throw new Error(result.error)
            if (mounted.current) setList(current => ({
                ...current, items: current.items.map(item =>
                    noticeKey(item) === key ? {...item, read: true} : item)
            }))
        }).catch(() => {
            if (!mounted.current) return
            readNotices.current.delete(key)
            setReadError('已读状态保存失败，请重新打开通知重试。')
        })
    }, [selected, api])

    useEffect(() => {
        if (!noticeToOpen) return
        setSelected(noticeToOpen)
        onNoticeOpened?.()
    }, [noticeToOpen, onNoticeOpened])

    useEffect(() => {
        if (!api) return
        let active = true
        let version = 0
        let completed = ''
        const unsubscribe = api.onSummaryQueueChanged(tasks => {
            const next = tasks.filter(task => task.status === 'completed').map(task => task.id).join(',')
            if (next === completed) return
            completed = next
            const request = ++version
            void api.list().then(result => {
                if (active && request === version && result.ok) setList(result.data)
            }).catch(() => {
            })
        })
        return () => {
            active = false;
            unsubscribe()
        }
    }, [api])

    useEffect(() => {
        if (sourceId && !list.sources.some(source => source.id === sourceId && source.enabled)) setSourceId('')
    }, [list.sources, sourceId])

    useEffect(() => {
        if (!api) return
        let active = true
        const unsubscribe = api.onChanged(() => {
            const version = ++listVersion.current
            void api.list().then(result => {
                if (!active || version !== listVersion.current) return
                if (result.ok) {
                    setList(result.data)
                    setError('')
                } else setError(result.error)
            }).catch(() => {
                if (active && version === listVersion.current) setError('无法连接通知服务，请重试。')
            })
        })
        return () => {
            active = false
            unsubscribe()
        }
    }, [api])

    useEffect(() => {
        if (!api) return
        let cancelled = false

        const load = async () => {
            try {
                const version = listVersion.current
                const current = () => !cancelled && version === listVersion.current
                const cached = await api.list()
                if (!current()) return
                if (cached.ok) setList(cached.data)
                const fresh = await api.list(true)
                if (current()) {
                    if (fresh.ok) setList(fresh.data)
                    else setError(fresh.error)
                }
            } catch {
                if (!cancelled) setError('无法连接通知服务，请重试。')
            } finally {
                if (!cancelled) setLoading(false)
            }
        }

        void load()
        return () => {
            cancelled = true
        }
    }, [api])

    useEffect(() => {
        detailScroll.current?.scrollTo(0, 0)
    }, [selected?.sourceId, selected?.url])

    useEffect(() => {
        if (!selected || !api) return
        let cancelled = false
        summaryRequest.current++
        setDetail(null);
        setDetailError('');
        setDetailLoading(true)
        setSummary(null);
        setSummaryError('');
        setSummaryLoading(false);
        setSummaryOpen(false)
        void api.detail({url: selected.url, sourceId: selected.sourceId}).then(result => {
            if (cancelled) return
            if (result.ok) setDetail(result.data)
            else setDetailError(result.error)
        }).catch(() => {
            if (!cancelled) setDetailError('正文加载失败，请稍后重试。')
        })
            .finally(() => {
                if (!cancelled) setDetailLoading(false)
            })
        return () => {
            cancelled = true
            summaryRequest.current++
        }
    }, [selected, api])

    async function refresh() {
        if (!api || loading) return
        const version = ++listVersion.current
        setLoading(true);
        setError('')
        setDismissedSourceErrors([])
        try {
            const result = await api.list(true)
            if (version !== listVersion.current) return
            if (result.ok) setList(result.data)
            else setError(result.error)
        } catch {
            setError('无法连接通知服务，请重试。')
        } finally {
            setLoading(false)
        }
    }

    async function openSource() {
        if (!api || !selected) return
        try {
            const result = await api.openSource({url: selected.url, sourceId: selected.sourceId})
            if (!result.ok) setDetailError(result.error)
        } catch {
            setDetailError('无法打开浏览器，请稍后重试。')
        }
    }

    async function openAttachment(urlToOpen: string) {
        if (!api || !selected) return
        try {
            const result = await api.openAttachment({url: selected.url, sourceId: selected.sourceId, urlToOpen})
            if (!result.ok) setDetailError(result.error)
        } catch {
            setDetailError('无法打开附件，请稍后重试。')
        }
    }

    async function summarize(force = false) {
        if (!api || !selected) return
        if (!force && summaryOpen) {
            setSummaryOpen(false)
            return
        }
        setSummaryOpen(true)
        if (summaryLoading) return
        if (!force && summary) {
            setSummaryOpen(true)
            return
        }
        setSummaryOpen(true)
        const request = ++summaryRequest.current
        setSummaryLoading(true)
        setSummaryError('')
        try {
            const result = await api.summarize({url: selected.url, sourceId: selected.sourceId}, force)
            if (request !== summaryRequest.current) return
            if (result.ok) {
                setSummary(result.data)
                setList(current => ({
                    ...current,
                    items: current.items.map(item => item.sourceId === selected.sourceId && item.url === selected.url
                        ? {...item, relevance: result.data.relevance} : item)
                }))
            } else setSummaryError(result.error)
        } catch {
            if (request === summaryRequest.current) setSummaryError('无法生成摘要，请稍后重试。')
        } finally {
            if (request === summaryRequest.current) setSummaryLoading(false)
        }
    }

    async function enqueueSelected() {
        if (!api || enqueueing) return
        const notices = list.items.filter(item => checked.includes(noticeKey(item)))
        if (!notices.length) return
        setEnqueueing(true)
        setError('')
        try {
            const result = await api.enqueueSummaries(notices.map(({sourceId, url}) => ({sourceId, url})))
            if (result.ok) {
                setChecked([])
            } else setError(result.error)
        } catch {
            setError('无法加入摘要队列，请重试。')
        } finally {
            setEnqueueing(false)
        }
    }

    async function markAllRead() {
        if (!api || !readCandidates?.length || markingRead) return false
        setMarkingRead(true)
        setBatchReadError('')
        try {
            const result = await api.markManyRead(readCandidates.map(({sourceId, url}) => ({sourceId, url})))
            if (!mounted.current) return false
            if (!result.ok) {
                setBatchReadError(result.error)
                return false
            }
            const keys = new Set(readCandidates.map(noticeKey))
            keys.forEach(key => readNotices.current.add(key))
            setList(current => ({
                ...current, items: current.items.map(item => keys.has(noticeKey(item)) ? {...item, read: true} : item)
            }))
            setReadStatus(`已将 ${keys.size} 条通知标记为已读。`)
            setReadError('')
            return true
        } catch {
            if (mounted.current) setBatchReadError('已读状态保存失败，请重试。')
            return false
        } finally {
            if (mounted.current) setMarkingRead(false)
        }
    }

    function updateRelevance(value: NoticeRelevance | null) {
        if (!selected) return
        relevanceChoices.current.set(noticeKey(selected), value)
        setList(current => ({
            ...current, items: current.items.map(item => noticeKey(item) === noticeKey(selected)
                ? {...item, relevance: value} : item)
        }))
        setSummary(current => current ? {...current, relevance: value} : current)
    }

    const listedNotice = selected && list.items.find(item => item.sourceId === selected.sourceId && item.url === selected.url)
    const selectedRelevance = listedNotice ? listedNotice.relevance : selected?.relevance
    const relevance = selected ? effectiveRelevance(selected, summary ? summary.relevance : selectedRelevance) : null
    if (selected) return <article className="notices-page notice-detail">
        <div className="notice-detail-bar">
            <button type="button" className="text-button" aria-label="返回通知列表" onClick={() => navigate(() => {
                setSelected(null)
            }, 'back')}><Icon name="arrow"/>返回通知列表</button>
            <button type="button" className="text-button" onClick={() => void openSource()}>
                查看原文<Icon name="external"/>
            </button>
        </div>
        <div className="notice-detail-scroll" ref={detailScroll}>
            <h1>{selected.title}</h1>
            <div className="notice-meta">
                <span className="notice-publisher"><CampusIcon name="news"/>{selected.sourceName}</span>
                <time dateTime={selected.published}>{selected.published}</time>
            </div>
            <div className="notice-reading-tools">
                <NoticeRelevanceMenu key={noticeKey(selected)} notice={selected} relevance={relevance}
                                     onChanged={updateRelevance}/>
                <button type="button" className="notice-summary-button" aria-label="AI 摘要"
                        aria-expanded={summaryOpen} aria-controls={summaryOpen ? 'notice-summary' : undefined}
                        disabled={!api} onClick={() => void summarize()}>
                    <Icon name="sparkles"/>AI 摘要<Icon name="chevron"/>
                </button>
            </div>
            {summaryOpen && <section id="notice-summary" className="notice-summary" aria-label="AI 摘要">
                <div className="notice-summary-head"><Icon name="sparkles"/><strong>AI 摘要</strong>
                    <div className="notice-summary-actions">
                        <button type="button" className="text-button" disabled={summaryLoading}
                                onClick={() => void summarize(true)}>重新摘要
                        </button>
                        <button type="button" className="text-button" onClick={() => {
                            setSummaryOpen(false);
                        }}>收起
                        </button>
                    </div>
                </div>
                {summaryLoading && <p className="notice-summary-status" role="status">正在生成摘要…</p>}
                {summaryError && <p className="account-error" role="alert">{summaryError}</p>}
                {summary && <div className="notice-summary-text">
                    <Markdown remarkPlugins={[remarkGfm, remarkBreaks]}
                              components={{a: ({children}) => <span>{children}</span>}}>{summary.content}</Markdown>
                </div>}
            </section>}
            {error && <p className="account-error" role="alert">{error}</p>}
            {readError && <p className="account-error" role="alert">{readError}</p>}
            {detailLoading && <p className="notice-empty" role="status">正在读取通知正文…</p>}
            {detailError && <div className="account-error" role="alert">{detailError}
                <button type="button" className="text-button" onClick={() => {
                    setSelected({...selected});
                }}>重试
                </button>
            </div>}
            {detail?.requiresLogin && <div className="notice-empty"><h2>登录后查看完整通知</h2>
                <button type="button" className="primary-button" onClick={onLogin}>登录账号</button>
            </div>}
            {detail && !detail.requiresLogin && <>
                <NoticeBody key={`${selected.sourceId}:${selected.url}`} detail={detail} notice={selected}/>
                {detail.attachmentError && <p className="account-error" role="alert">{detail.attachmentError}</p>}
                {!!detail.attachments.length && <section className="notice-files">
                    <h2>附件 <span>{detail.attachments.length}</span></h2>
                    <ul className="notice-attachments" aria-label="通知附件">
                        {detail.attachments.map(attachment => <li key={attachment.url}>
                            <button type="button" className="notice-file"
                                    onClick={() => void openAttachment(attachment.url)}>
                                {/\.pdf$/i.test(attachment.name)
                                    ? <span className="notice-file-pdf" aria-hidden="true">PDF</span>
                                    : <Icon name="attachment"/>}
                                <span>{attachment.name}</span>
                                <Icon name="external"/>
                            </button>
                        </li>)}
                    </ul>
                </section>}
            </>}
        </div>
    </article>

    function resetFilters() {
        setSourceId('')
        setFromDate('')
        setToDate('')
    }

    const filtersActive = !!sourceId || !!fromDate || !!toDate
    const items = list.items.filter(item => (!unreadOnly || (!item.read && !readNotices.current.has(noticeKey(item)))) && (!sourceId || item.sourceId === sourceId) &&
        (!fromDate || item.published >= fromDate) && (!toDate || item.published <= toDate) &&
        item.title.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim())).slice(0, 200)
    const unreadItems = items.filter(item => !item.read && !readNotices.current.has(noticeKey(item)))
    const updatedAt = sourceId ? list.sources.find(source => source.id === sourceId)?.updatedAt : list.updatedAt
    const sourceErrors = list.sources.filter(source => source.enabled && source.lastError &&
        (!sourceId || source.id === sourceId) &&
        !dismissedSourceErrors.includes(`${source.id}:${source.lastError}`))
    return <section className="notices-page" aria-label="通知">
        <h1 className="desktop-title">校园通知</h1>
        <div className="campus-notice-tabs" role="group" aria-label="通知状态">
            <button type="button" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>通知</button>
            <button type="button" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>未读</button>
        </div>
        <div className="notices-filter"><label htmlFor="notice-search" className="notice-search"><Icon
            name="search"/><input id="notice-search" type="search" placeholder="搜索通知标题" aria-label="搜索通知标题"
                                  value={query} onChange={event => {
            setQuery(event.target.value);
        }}/></label>
            <div className="notice-actions">
                <button type="button" className={`icon-button ${filtersActive ? 'is-active' : ''}`}
                        aria-label="筛选通知"
                        title="筛选通知" aria-expanded={filterOpen} aria-controls="notice-filter-settings"
                        onClick={() => {
                            setFilterOpen(value => !value);
                        }}><Icon name="filter"/><span className="notice-action-label">筛选</span></button>
                <button type="button" className="icon-button" aria-label="一键已读" title="一键已读"
                        disabled={!api || !unreadItems.length || markingRead} aria-haspopup="dialog"
                        onClick={() => {
                            setReadStatus('')
                            setBatchReadError('')
                            setReadCandidates(unreadItems)
                        }}><Icon name="clean"/><span className="notice-action-label">全部已读</span></button>
                <button type="button" className={`icon-button ${multiSelect ? 'is-active' : ''}`}
                        aria-label="AI 摘要" title="AI 摘要" aria-pressed={multiSelect}
                        onClick={() => {
                            setMultiSelect(value => !value);
                            setChecked([])
                        }}><Icon name="sparkles"/><span className="notice-action-label">AI 摘要</span></button>
                <button type="button" className="icon-button" aria-label={loading ? '正在刷新通知' : '刷新通知'}
                        title={loading ? '正在刷新通知' : '刷新通知'} disabled={loading || !api}
                        onClick={() => void refresh()}><Icon name="refresh"/><span className="notice-action-label">刷新</span></button>
            </div>
        </div>
        {filterOpen && <div id="notice-filter-settings" className="notice-settings">
            <div className="notice-filter-field">
                <label htmlFor="notice-source-filter">来源</label>
                <select id="notice-source-filter" aria-label="消息来源" value={sourceId}
                        onChange={event => {
                            setSourceId(event.target.value);
                        }}>
                    <option value="">全部来源</option>
                    {list.sources.filter(source => source.enabled).map(source => <option key={source.id}
                                                                                         value={source.id}>{source.name}</option>)}
                </select>
            </div>
            <div className="notice-filter-field">
                <span className="notice-filter-label">发布时间</span>
                <div className="notice-date-range">
                    <input type="date" aria-label="开始日期" value={fromDate} max={toDate || undefined}
                           onChange={event => {
                               setFromDate(event.target.value);
                           }}/>
                    <span>至</span>
                    <input type="date" aria-label="结束日期" value={toDate} min={fromDate || undefined}
                           onChange={event => {
                               setToDate(event.target.value);
                           }}/>
                </div>
            </div>
            <button type="button" className="text-button" disabled={!filtersActive}
                    onClick={resetFilters}>重置筛选
            </button>
        </div>}
        {multiSelect && <div className="notice-batch-actions">
            <label><input type="checkbox" disabled={!items.length}
                          checked={items.length > 0 && items.every(item => checked.includes(noticeKey(item)))}
                          onChange={event => {
                              setChecked(event.target.checked ? items.map(noticeKey) : []);
                          }}/>全选</label>
            <span>已选 {list.items.filter(item => checked.includes(noticeKey(item))).length} 条</span>
            <button type="button" className="text-button" disabled={!api || !checked.length || enqueueing}
                    onClick={() => void enqueueSelected()}>{enqueueing ? '加入中…' : '加入摘要队列'}</button>
        </div>}
        {!api && <p className="account-notice">请在桌面应用中查看通知。</p>}
        {readCandidates && <NoticeReadDialog count={readCandidates.length} busy={markingRead} error={batchReadError}
                                             onConfirm={markAllRead}
                                             onClose={() => {
                                                 setReadCandidates(null);
                                             }}/>}
        {(readStatus || readError || error || sourceErrors.length > 0) && <div className="notice-alerts">
            {readStatus && <div className="notice-alert notice-alert--neutral" role="status">
                <p>{readStatus}</p>
                <button type="button" className="icon-button notice-alert-close" title="关闭"
                        aria-label="关闭提示" onClick={() => {
                    setReadStatus('');
                }}><Icon name="close"/></button>
            </div>}
            {readError && <div className="notice-alert" role="alert"><p>{readError}</p></div>}
            {error && <div className="notice-alert" role="alert">
                <p>{error}{list.items.length > 0 && ' 当前展示上次缓存的通知。'}</p></div>}
            {sourceErrors.map(source => <div className="notice-alert" role="alert" key={source.id}>
                <p>{source.name}：{source.lastError}</p>
                <button type="button" className="icon-button notice-alert-close" title="关闭"
                        aria-label={`关闭${source.name}的提示`}
                        onClick={() => {
                            setDismissedSourceErrors(current =>
                                [...current, `${source.id}:${source.lastError}`]);
                        }}><Icon name="close"/></button>
            </div>)}
        </div>}
        <div className="notice-list" aria-busy={loading}>
            {items.map(item => <div className={`notice-row ${multiSelect ? 'notice-row--selectable' : ''}`}
                                    key={`${item.sourceId}:${item.url}`}>
                {multiSelect && <input type="checkbox" aria-label={`选择通知：${item.title}`}
                                       checked={checked.includes(noticeKey(item))}
                                       onChange={event => {
                                           setChecked(value =>
                                               event.target.checked ? [...value, noticeKey(item)] : value.filter(key => key !== noticeKey(item)));
                                       }}/>}
                <button type="button" className="notice-open" onClick={() => navigate(() => {
                    setSelected(item);
                }, 'forward')}>
                    <span className="notice-emblem"><CampusIcon name={item.sourceId === 'jwc' ? 'book' :
                        item.sourceId === 'cwc' ? 'card' : item.sourceId === 'bwc' ? 'notices' : 'news'}/></span>
                    <time dateTime={item.published}>
                        <strong>{item.published.slice(5)}</strong><span>{item.published.slice(0, 4)}</span></time>
                    <div><span className="notice-source-badge">{item.sourceName}</span><h2>{effectiveRelevance(item, item.relevance) &&
                        <span
                            className={`notice-relevance notice-relevance--${effectiveRelevance(item, item.relevance)}`}>{relevanceText(effectiveRelevance(item, item.relevance))}</span>}{item.title}
                        <span
                            className={`notice-read-indicator${!item.read && !readNotices.current.has(noticeKey(item)) ? ' is-unread' : ''}`}
                            role="img" aria-label="未读"
                            aria-hidden={item.read || readNotices.current.has(noticeKey(item))}/>
                    </h2>
                    </div>
                    <Icon name="chevron"/></button>
            </div>)}
            {!items.length && <div className="notice-empty" role="status">
                {!loading && <CampusEmpty/>}
                <h2>{loading ? '正在获取最新通知…' : query || filtersActive ? '没有匹配的通知' : unreadOnly ? '通知都看完了' : '暂无通知'}</h2></div>}
        </div>
        {updatedAt &&
            <p className="notice-updated">上次更新：{new Date(updatedAt).toLocaleString('zh-CN')}</p>}
    </section>
}
