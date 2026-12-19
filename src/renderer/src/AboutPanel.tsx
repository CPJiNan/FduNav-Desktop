import {useEffect, useState} from 'react'
import type {AppInfo, AppUpdate} from '../../shared/app-info'
import {Icon} from './Icon'
import './styles/about.css'

let lastUpdate: AppUpdate | undefined

export function AboutPanel() {
    const [info, setInfo] = useState<AppInfo | null>(null)
    const [error, setError] = useState('')
    const [opening, setOpening] = useState(false)
    const [checking, setChecking] = useState(false)
    const [update, setUpdate] = useState<AppUpdate | undefined>(lastUpdate)
    const updates = window.appUpdates

    useEffect(() => {
        let active = true
        void window.appInfo?.get().then(result => {
            if (!active) return
            if (result.ok) setInfo(result.data)
            else setError(result.error)
        }).catch(() => {
            if (active) setError('无法读取应用信息。')
        })
        return () => {
            active = false
        }
    }, [])

    async function check() {
        if (!updates || checking) return
        setError('')
        lastUpdate = undefined
        setUpdate(undefined)
        setChecking(true)
        try {
            const result = await updates.check()
            if (!result.ok) setError(result.error)
            else {
                lastUpdate = result.data
                setUpdate(result.data)
            }
        } catch {
            setError('无法检查更新，请稍后重试。')
        } finally {
            setChecking(false)
        }
    }

    async function openBuilds() {
        if (!updates) return
        setError('')
        try {
            const result = await updates.openBuilds()
            if (!result.ok) setError(result.error)
        } catch {
            setError('无法打开官方构建页。')
        }
    }

    async function openRepository() {
        if (!window.appInfo || opening) return
        setOpening(true)
        setError('')
        try {
            const result = await window.appInfo.openRepository()
            if (!result.ok) setError(result.error)
        } catch {
            setError('无法打开 GitHub 仓库。')
        } finally {
            setOpening(false)
        }
    }

    const revision = update?.current
    const version = info ? `${info.version}${revision ? `-${revision.slice(0, 7)}` : ''}` : '读取中…'
    const hasUpdate = revision && update?.hasUpdate

    return <div className="about-panel">
        <h3 className="settings-panel-title">关于</h3>
        <dl className="about-meta">
            <dt>版本</dt>
            <dd className="about-version">
                <span>{version}</span>
                {updates && <button type="button" className={`about-refresh${checking ? ' is-checking' : ''}`}
                                    aria-label="检查更新" aria-busy={checking} disabled={checking}
                                    onClick={() => void check()}><Icon name="refresh"/></button>}
                {hasUpdate && <button type="button" className="update-pill" aria-label="打开最新官方构建"
                                      onClick={() => void openBuilds()}>New</button>}
                {update && !hasUpdate && <span role="status">{revision ? '已是最新版本' : '当前构建缺少版本信息'}</span>}
            </dd>
            <dt>GitHub</dt>
            <dd>
                <button type="button" className="text-button about-link" disabled={opening}
                        onClick={() => void openRepository()}>
                    {info?.repository ?? 'https://github.com/CPJiNan/FduNav-Desktop'}<Icon name="external"/>
                </button>
            </dd>
        </dl>
        {error && <p className="account-error" role="alert">{error}</p>}
    </div>
}
