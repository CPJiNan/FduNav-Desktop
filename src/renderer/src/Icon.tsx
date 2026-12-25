import type {IconName} from '../../shared/plugins'
import {paths, strokeWidths} from '../../shared/icons'

export function Icon({name, className = ''}: { name: IconName; className?: string }) {
    return <svg className={`icon ${className}`} width="20" height="20" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth={strokeWidths[name] ?? 1.65}
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={paths[name]}/>
    </svg>
}
