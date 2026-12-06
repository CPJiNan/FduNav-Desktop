import {createContext, type ReactNode, useContext, useEffect, useRef, useState} from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {type PluginReadme, pluginWebLink} from '../../../shared/plugins'
import {Icon} from '../Icon'

type OpenRequest = { id: string; installedOnly: boolean; unavailable?: (error?: string) => void }
const OpenReadme = createContext<(id: string, unavailable: (error?: string) => void) => void>(() => {
})
const InsideReadmeLink = createContext(false)

function ReadmeDialog({document, close}: { document: PluginReadme; close: () => void }) {
    const ref = useRef<HTMLDialogElement>(null)
    const [error, setError] = useState('')
    useEffect(() => {
        const dialog = ref.current!
        dialog.showModal()
        return () => dialog.close()
    }, [])

    const base = document.repo ? document.repo + '/blob/HEAD/README.md' : undefined

    function link(href: string | undefined, children: ReactNode) {
        const url = href && pluginWebLink(href, base)
        if (!url) return <>{children}</>
        return <a href={url} onClick={event => {
            event.preventDefault()
            void window.plugins!.openLink(url).then(result => {
                if (!result.ok) setError(result.error)
            }).catch(() => setError('无法打开文档链接。'))
        }}><InsideReadmeLink.Provider value={true}>{children}</InsideReadmeLink.Provider></a>
    }

    return <dialog ref={ref} className="calendar-dialog plugin-readme-dialog" aria-labelledby="plugin-readme-title"
                   onCancel={event => {
                       event.preventDefault();
                       close()
                   }}
                   onClick={event => {
                       if (event.target !== ref.current) return
                       const box = ref.current.getBoundingClientRect()
                       if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close()
                   }}>
        <div className="calendar-dialog-header">
            <strong id="plugin-readme-title">{document.name} · 文档</strong>
            <button type="button" className="icon-button" aria-label="关闭文档" onClick={close}><Icon name="close"/>
            </button>
        </div>
        <div className="chat-markdown plugin-readme-body">
            {document.markdown.length > 512 * 1024 ? <pre>{document.markdown}</pre> :
                <Markdown remarkPlugins={[remarkGfm]} components={{
                    a: ({href, children}) => link(href, children),
                    img: ({src, alt}) => <InsideReadmeLink.Consumer>{inside => inside ? (alt || '图片') :
                        link(typeof src === 'string' ? src : undefined, alt || '图片')}</InsideReadmeLink.Consumer>
                }}>{document.markdown}</Markdown>}
        </div>
        {error && <p className="account-error" role="alert">{error}</p>}
    </dialog>
}

export function PluginReadmes({initialIds, children}: { initialIds: string[]; children: ReactNode }) {
    const [queue, setQueue] = useState<OpenRequest[]>(() => initialIds.map(id => ({id, installedOnly: true})))
    const [document, setDocument] = useState<PluginReadme | null>(null)
    const next = queue[0]
    useEffect(() => {
        const api = window.plugins
        if (!next || !api) return
        let active = true
        void api.readme(next.id, next.installedOnly).then(result => {
            if (!active) return
            if (result.ok && result.data) setDocument(result.data)
            else {
                next.unavailable?.(result.ok ? undefined : result.error)
                setQueue(items => items.slice(1))
            }
        }).catch(() => {
            if (active) {
                next.unavailable?.('无法读取插件文档。')
                setQueue(items => items.slice(1))
            }
        })
        return () => {
            active = false
        }
    }, [next])

    return <OpenReadme.Provider value={(id, unavailable) => setQueue(items =>
        items.some(item => item.id === id) ? items : [...items, {id, installedOnly: false, unavailable}])}>
        {children}
        {document && <ReadmeDialog document={document} close={() => {
            setDocument(null)
            setQueue(items => items.slice(1))
        }}/>}
    </OpenReadme.Provider>
}

export function MarketActions({id, installedReadme, busy, onError, children}: {
    id: string; installedReadme: boolean; busy: boolean; onError: (message: string) => void; children: ReactNode
}) {
    const ref = useRef<HTMLDivElement>(null)
    const open = useContext(OpenReadme)
    const [available, setAvailable] = useState(installedReadme)
    useEffect(() => {
        const api = window.plugins
        setAvailable(installedReadme)
        if (installedReadme || !api || !ref.current) return
        let active = true
        const observer = new IntersectionObserver(entries => {
            if (!entries.some(entry => entry.isIntersecting)) return
            observer.disconnect()
            void api.hasReadme(id).then(result => {
                if (active) setAvailable(result.ok && result.data)
            }).catch(() => {
                if (active) setAvailable(false)
            })
        })
        observer.observe(ref.current)
        return () => {
            active = false;
            observer.disconnect()
        }
    }, [id, installedReadme])
    return <div className="plugin-card-actions" ref={ref}>
        {children}
        {available &&
            <button type="button" className="secondary-button" disabled={busy} onClick={() => open(id, error => {
                if (error) onError(error)
                else setAvailable(false)
            })}>文档</button>}
    </div>
}
