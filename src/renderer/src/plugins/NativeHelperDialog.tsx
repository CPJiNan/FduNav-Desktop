import {useLayoutEffect, useRef, useState} from 'react'
import type {NativeHelperPrompt} from '../../../shared/plugin-native-helper'
import {Icon} from '../Icon'
import '../styles/calendar.css'
import '../styles/native-helper.css'

const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')

export function NativeHelperDialog() {
    const [request, setRequest] = useState<NativeHelperPrompt | null>(null)
    const modal = useRef<HTMLDialogElement>(null)
    useLayoutEffect(() => window.pluginNativeHelper?.onConsent(setRequest), [])
    useLayoutEffect(() => {
        const node = modal.current
        if (!node || !request) return
        node.showModal()
        node.querySelector<HTMLButtonElement>('.secondary-button')?.focus()
        return () => { node.close() }
    }, [request])
    if (!request) return null
    const dismiss = () => { request.decide(false) }
    return <dialog ref={modal} className="calendar-dialog helper-consent" aria-labelledby="helper-title"
                   aria-describedby="helper-permission" onCancel={dismiss}
                   onClick={event => { if (event.target === modal.current) dismiss() }}>
        <div className="calendar-dialog-header">
            <strong id="helper-title">授权本机助手</strong>
            <button type="button" className="icon-button" aria-label="关闭" onClick={dismiss}><Icon name="close"/></button>
        </div>
        <div className="helper-consent-body">
            <div className="helper-identity">
                <Icon name="puzzle"/>
                <div><strong><bdi>{plain(request.name)}</bdi></strong><span>v{plain(request.version)}</span>
                    <div dir="ltr">{request.id}</div>
                </div>
            </div>
            <p id="helper-permission">助手将在插件沙箱外运行，拥有当前用户的本机权限，可读写文件、联网和运行其他程序。仅在信任来源时授权。</p>
            <dl>
                <dt>来源</dt><dd><bdi>{plain(request.source)}</bdi></dd>
                <dt>文件</dt><dd dir="ltr">{plain(request.file)}</dd>
                <dt>SHA-256</dt><dd dir="ltr"><code>{request.sha256}</code></dd>
            </dl>
            <p>以后点击该插件的启动按钮即可唤醒助手。可在插件管理中解除绑定。</p>
        </div>
        <div className="calendar-dialog-actions">
            <button type="button" className="secondary-button" onClick={dismiss}>拒绝</button>
            <button type="button" className="primary-button" onClick={event => {
                if (event.isTrusted && document.hasFocus() && modal.current?.matches(':modal')) request.decide(true)
            }}>授权并启动</button>
        </div>
    </dialog>
}
