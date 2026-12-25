import {useEffect, useRef} from 'react'
import type {MailMessage} from '../../shared/mail'

export function MailContent({message, onError}: { message: MailMessage; onError: (error: string) => void }) {
    const frame = useRef<HTMLIFrameElement>(null)
    const documentHtml = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; frame-src 'none'">
<style>
:root{--text:#252c32;--link:#3567d6}
html{background:transparent;overflow:hidden}
body{margin:0;font:14px/1.8 system-ui,sans-serif;color:var(--text,#252c32);overflow-wrap:anywhere}
body *{max-width:100%;box-sizing:border-box;color:inherit!important}
a,a *{color:var(--link,#3567d6)!important;text-decoration:underline}
img{height:auto}table{border-collapse:collapse}td,th{padding:3px 14px 3px 0;vertical-align:top}
pre{white-space:pre-wrap}blockquote{margin:12px 0;padding-left:16px;border-left:2px solid currentColor;opacity:.8}
</style></head><body>${message.html}</body></html>`
    useEffect(() => {
        const element = frame.current
        if (!element) return
        let resize: ResizeObserver | undefined, pendingFrame = 0, removeClick: (() => void) | undefined
        const applyTheme = () => {
            const target = element.contentDocument?.documentElement.style
            if (!target) return
            const style = getComputedStyle(document.documentElement)
            target.colorScheme = style.colorScheme
            target.setProperty('--text', style.getPropertyValue('--color-text-primary').trim())
            target.setProperty('--link', style.getPropertyValue('--color-accent').trim())
        }
        const observer = new MutationObserver(applyTheme)
        observer.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme', 'style']})
        const loaded = () => {
            const doc = element.contentDocument
            if (!doc?.body) return
            applyTheme()
            const measure = () => {
                cancelAnimationFrame(pendingFrame)
                pendingFrame = requestAnimationFrame(() => {
                    const height = Math.max(100, Math.min(500000, Math.ceil(doc.body.getBoundingClientRect().height + 8))) + 'px'
                    if (element.style.height !== height) element.style.height = height
                })
            }
            resize?.disconnect();
            resize = new ResizeObserver(measure);
            resize.observe(doc.body);
            measure()
            removeClick?.()
            const click = (event: MouseEvent) => {
                const anchor = doc.defaultView && event.target instanceof doc.defaultView.Element ? event.target.closest('a[href]') : null
                if (!anchor) return
                event.preventDefault()
                const href = anchor.getAttribute('href')
                if (href) void window.fdunav?.host.mail?.openLink(href).then(result => {
                    if (!result.ok) onError(result.error)
                }).catch(() => {
                    onError('无法打开链接。');
                })
            }
            doc.addEventListener('click', click);
            removeClick = () => {
                doc.removeEventListener('click', click);
            }
        }
        element.addEventListener('load', loaded)
        if (element.contentDocument?.readyState === 'complete') loaded()
        return () => {
            observer.disconnect()
            element.removeEventListener('load', loaded);
            resize?.disconnect();
            cancelAnimationFrame(pendingFrame);
            removeClick?.()
        }
    }, [documentHtml, onError])
    if (message.html) return <iframe ref={frame} title="邮件正文" className="mail-html-body" sandbox="allow-same-origin"
                                     referrerPolicy="no-referrer" srcDoc={documentHtml}/>
    return <div className="mail-plain-body">{message.body || '无正文'}</div>
}
