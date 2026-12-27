import {dismissPanel} from '../dialog-motion'
import {useEffect, useRef, useState} from 'react'
import {githubProxies, normalizeGithubProxy, type PluginUpdatesAPI} from '../../../shared/plugins'
import {Icon} from '../Icon'

const slowLatencyMs = 1000

function latency(ms: number | null | undefined) {
    const status = ms === undefined ? 'pending' : ms === null ? 'offline' : ms > slowLatencyMs ? 'slow' : 'online'
    return <span className="github-proxy-latency" aria-live="polite" data-status={status}>
        {ms === undefined ? '测速中…' : ms === null ? '不可达' : `${ms} ms`}
    </span>
}

export function GithubProxyDialog({api, onClose}: {
    api: PluginUpdatesAPI
    onClose: (changed?: boolean) => void
}) {
    const dismiss = (changed?: boolean) => void dismissPanel(dialog.current, () => onClose(changed))
    const dialog = useRef<HTMLDialogElement>(null)
    const [current, setCurrent] = useState('')
    const [selected, setSelected] = useState('')
    const [custom, setCustom] = useState('')
    const [latencies, setLatencies] = useState<Record<string, number | null>>({})
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const customProxy = normalizeGithubProxy(custom)
    const proxy = selected === 'custom' ? customProxy : selected

    async function test(proxy: string) {
        const ms = await api.testGithubProxy(proxy).then(result => result.ok ? result.data : null).catch(() => null)
        setLatencies(previous => ({...previous, [proxy]: ms}))
    }

    useEffect(() => {
        dialog.current?.showModal()
        let active = true
        void api.getGithubProxy().then(result => {
            if (!active) return
            if (!result.ok) {
                setError(result.error)
                return
            }
            setCurrent(result.data)
            if (githubProxies.includes(result.data)) setSelected(result.data)
            else {
                setSelected('custom')
                setCustom(result.data)
            }
            for (const preset of githubProxies) void test(preset)
        }).catch(() => {
            if (active) setError('无法读取 GitHub 代理设置。')
        })
        return () => {
            active = false
        }
    }, [api])

    useEffect(() => {
        if (!customProxy || githubProxies.includes(customProxy)) return
        const timer = setTimeout(() => void test(customProxy), 500)
        return () => clearTimeout(timer)
    }, [api, customProxy])

    async function save() {
        if (!proxy || saving) return
        setSaving(true)
        setError('')
        try {
            const result = await api.setGithubProxy(proxy)
            if (result.ok) dismiss(proxy !== current)
            else setError(result.error)
        } catch {
            setError('无法保存 GitHub 代理设置。')
        } finally {
            setSaving(false)
        }
    }

    return <dialog ref={dialog} className="calendar-dialog" aria-labelledby="github-proxy-title"
                   onCancel={event => {
                       event.preventDefault()
                       if (!saving) dismiss()
                   }} onClick={event => {
        if (!saving && event.target === dialog.current) dismiss()
    }}>
        <div className="calendar-dialog-header">
            <strong id="github-proxy-title">Github 代理</strong>
            <button type="button" className="icon-button" aria-label="关闭" disabled={saving}
                    onClick={() => dismiss()}><Icon name="close"/></button>
        </div>
        <div role="radiogroup" aria-labelledby="github-proxy-title">
            {githubProxies.map(preset => <label className="github-proxy-option" key={preset}>
                <input type="radio" name="github-proxy" value={preset} checked={selected === preset}
                       disabled={!current || saving} onChange={() => setSelected(preset)}/>
                <span>{preset}</span>
                {latency(latencies[preset])}
            </label>)}
            <div className="github-proxy-option">
                <input type="radio" name="github-proxy" value="custom" aria-label="自定义代理"
                       checked={selected === 'custom'} disabled={!current || saving}
                       onChange={() => setSelected('custom')}/>
                <input type="url" aria-label="自定义代理地址" placeholder="自定义 HTTPS 地址" value={custom}
                       aria-invalid={!!custom && !customProxy} disabled={!current || saving}
                       onClick={() => setSelected('custom')} onChange={event => {
                    setSelected('custom')
                    setCustom(event.target.value)
                }}/>
                {customProxy ? latency(latencies[customProxy]) :
                    <span className="github-proxy-latency">{custom ? '地址无效' : '—'}</span>}
            </div>
        </div>
        {error && <p className="account-error" role="alert">{error}</p>}
        <div className="calendar-dialog-actions">
            <button type="button" className="primary-button" disabled={!proxy || saving}
                    onClick={() => void save()}>{saving ? '保存中…' : '保存'}</button>
        </div>
    </dialog>
}
