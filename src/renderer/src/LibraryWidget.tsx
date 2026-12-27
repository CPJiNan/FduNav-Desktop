import {widgetNames} from './widget-names'
import {useCallback, useEffect, useId, useRef, useState} from 'react'
import type {LibraryCrowding} from '../../shared/library'
import {CampusIcon} from './CampusIcon'
import {Icon} from './Icon'
import {DashboardSkeleton} from './DashboardSkeleton'

export function LibraryWidget({refreshVersion}: { refreshVersion: number }) {
    const [data, setData] = useState<LibraryCrowding | null>(null)
    const [expanded, setExpanded] = useState(false)
    const countsId = useId()
    const [busy, setBusy] = useState(true)
    const [error, setError] = useState('')
    const [bookingError, setBookingError] = useState('')
    async function reserve() {
        setBookingError('')
        try {
            const result = await window.fdunav?.host.mail?.openLink('https://libsrs.fudan.edu.cn/h5/index.html#/home')
            if (!result?.ok) setBookingError(result?.error || '无法打开座位预约。')
        } catch {
            setBookingError('无法打开座位预约。')
        }
    }
    const mounted = useRef(false)
    const pending = useRef(false)
    const previousVersion = useRef(refreshVersion)
    const api = window.fdunav?.host.library

    const load = useCallback(async (refresh = false) => {
        if (pending.current) return
        if (!api) {
            setBusy(false)
            setError('请在桌面应用中查询图书馆人数。')
            return
        }
        pending.current = true
        setBusy(true)
        setError('')
        try {
            const result = await api.crowding(refresh)
            if (!mounted.current) return
            if (result.ok) setData(result.data)
            else setError(result.error)
        } catch {
            if (mounted.current) setError('无法连接图书馆服务，请刷新重试。')
        } finally {
            pending.current = false
            if (mounted.current) setBusy(false)
        }
    }, [api])

    useEffect(() => {
        mounted.current = true
        void load()
        return () => {
            mounted.current = false
        }
    }, [load])

    useEffect(() => {
        if (previousVersion.current === refreshVersion) return
        previousVersion.current = refreshVersion
        void load(true)
    }, [refreshVersion, load])

    const counts = data?.items.map(item => item.count) ?? []
    const total = counts.length && counts.every(value => value !== null)
        ? counts.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null

    return <div className="campus-metric" aria-busy={busy}>
        <div className="dashboard-widget-heading">
            <h2><CampusIcon name="book"/>{widgetNames.library}</h2>
            <button type="button" aria-busy={busy} disabled={busy || !api} onClick={() => void load(true)} aria-label="刷新图书馆人数">
                <Icon name="refresh"/>刷新
            </button>
        </div>
        {busy && !data && <DashboardSkeleton label="读取在馆人数"/>}
        {data && <>
            {total !== null && <div className="library-total">{total.toLocaleString('zh-CN')}<small> 人</small></div>}
            {total !== null && total > 0 && <div className="library-share" role="img"
                    aria-label={data.items.map(item => item.name + ' ' + item.count + ' 人').join('，')}>
                {data.items.map(item => <span key={item.id} style={{flexGrow: item.count ?? 0}}/>)}
            </div>}
            {!!counts.length && <div className="library-detail">
                <button type="button" className="library-toggle" aria-expanded={expanded}
                        aria-controls={countsId} onClick={() => setExpanded(value => !value)}>
                    各馆人数<Icon name="chevron"/>
                </button>
                <div id={countsId} className="library-breakdown" aria-hidden={!expanded}>
                    <div>
                        <dl className="dashboard-library-counts">{data.items.map(item => <div key={item.id}>
                            <dt>{item.name}</dt>
                            <dd aria-label={item.count === null ? '人数暂不可用' : `${item.count} 人在馆`}>
                                <strong>{item.count === null ? '—' : item.count.toLocaleString('zh-CN')}</strong>
                                {item.count !== null && <span>人</span>}
                            </dd>
                        </div>)}</dl>
                    </div>
                </div>
            </div>}
            {!data.items.length && <p className="dashboard-empty">暂无图书馆人数数据</p>}
        </>}
        <button type="button" className="library-reserve" onClick={() => void reserve()}>
            预约座位<Icon name="chevron"/>
        </button>
        {bookingError && <p className="dashboard-error" role="alert">{bookingError}</p>}
        {error && <p className="dashboard-error" role="alert">{error}</p>}
    </div>
}
