import {useEffect, useState} from 'react'
import {Icon} from './Icon'

export function WindowTitlebar({compact, onToggle}: {compact?: boolean; onToggle?: () => void} = {}) {
    const controls = window.fdunav?.window
    const [maximized, setMaximized] = useState(false)

    useEffect(() => {
        if (!controls) return
        let active = true
        let receivedUpdate = false
        const unsubscribe = controls.onMaximizedChanged(value => {
            receivedUpdate = true
            if (active) setMaximized(value)
        })
        void controls.isMaximized().then(value => {
            if (active && !receivedUpdate) setMaximized(value)
        }).catch(() => {
        })
        return () => {
            active = false;
            unsubscribe()
        }
    }, [controls])

    const label = maximized ? '还原窗口' : '最大化窗口'
    const hint = (value: string) => controls ? value : `${value}（桌面应用中可用）`
    return <header className="window-titlebar">
        <span className="window-brand"><svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">
            <path d="M2 7 16 1l14 6-14 6zM3 10l11 5v5L8 17v10l-5-3zM17 15l12-5v6l-7 3v3l7-3v5l-12 6z"/>
        </svg>FduNav</span>
        {onToggle && <button type="button" className="sidebar-toggle" aria-expanded={!compact}
                             aria-label={compact ? '展开侧栏' : '收起侧栏'} onClick={onToggle}>
            <Icon name="panel"/>
        </button>}
        <div className="window-controls" role="group" aria-label="窗口控制">
            <button type="button" className="window-button" aria-label="最小化窗口" title={hint('最小化窗口')}
                    disabled={!controls}
                    onClick={() => controls?.minimize()}><Icon name="minimize"/></button>
            <button type="button" className="window-button" aria-label={label} title={hint(label)}
                    disabled={!controls} onClick={() => controls?.toggleMaximize()}><Icon
                name={maximized ? 'restore' : 'maximize'}/></button>
            <button type="button" className="window-button window-close" aria-label="关闭窗口" title={hint('关闭窗口')}
                    disabled={!controls} onClick={() => controls?.close()}><Icon name="close"/></button>
        </div>
    </header>
}
