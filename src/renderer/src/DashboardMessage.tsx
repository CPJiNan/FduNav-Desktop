import {CampusIcon} from './CampusIcon'
import {Icon} from './Icon'

const sources = {
    jwc: 'book', gs: 'book', bwc: 'notices', zwc: 'compass', cwc: 'card', fao: 'compass'
} as const

type MessageProps = {
    sourceId?: string
    sender: string
    title: string
    date: string
    timestamp: string
    unread: boolean
    attachment?: boolean
    onOpen: () => void
}

export function DashboardMessage({sourceId, sender, title, date, timestamp, unread, attachment, onOpen}: MessageProps) {
    const icon = sourceId && Object.hasOwn(sources, sourceId) ? sources[sourceId as keyof typeof sources] : 'news'
    const initial = Array.from(sender.trim())[0]?.toUpperCase() || '信'
    return <li>
        <button type="button" className="message-preview" data-unread={unread}
                title={sender + '：' + title} onClick={onOpen}>
            <span className="message-symbol" data-symbol={sourceId ? icon : 'sender'}>
                <span aria-hidden="true">{sourceId ? <CampusIcon name={icon}/> : initial}</span>
                {unread && <span className="message-unread" role="img" aria-label="未读"/>}
            </span>
            <span className="message-copy">
                <span className="message-line">
                    <span className="message-sender">{sender}</span>
                    {attachment && <span className="message-attachment" role="img" aria-label="有附件">
                        <Icon name="attachment"/>
                    </span>}
                    {timestamp && <time dateTime={date}>{timestamp}</time>}
                </span>
                <strong>{title || '无主题'}</strong>
            </span>
        </button>
    </li>
}
