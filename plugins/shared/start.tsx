import {useEffect, useState, type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {connectPlugin, type PluginClient} from '../../src/plugin-sdk'
import {loadStorage} from './storage'
import '../../src/renderer/src/styles/base.css'
import '../../src/renderer/src/styles/app.css'
import './style.css'

function AccountPage({client, render}: {client: PluginClient; render: (username: string) => ReactNode}) {
    const [username,setUsername] = useState<string | null>(null)
    const [error,setError] = useState('')
    const [storageFailed,setStorageFailed] = useState(false)
    useEffect(() => {
        const failed = () => setStorageFailed(true)
        window.addEventListener('plugin-storage-failed',failed)
        let active = true
        let revision = 0
        async function read() {
            const request = ++revision
            try {
                const [account,theme] = await Promise.all([client.call('accounts.getState'),client.call('accounts.getTheme')])
                if (!active || request !== revision) return
                if (theme.ok && theme.data) document.documentElement.dataset.theme = theme.data
                if (!account.ok) throw Error(account.error)
                if (account.data.status !== 'signed-in' || !account.data.username) {
                    setUsername(null)
                    setError('请先在账号设置中登录。')
                } else { setUsername(account.data.username);setError('') }
            } catch (e) { if (active && request === revision) setError(e instanceof Error ? e.message : '无法读取账号。') }
        }
        void read()
        const unsubscribe = client.onState(() => void read())
        const visible = () => {if (!document.hidden) void read()}
        window.addEventListener('focus',visible)
        document.addEventListener('visibilitychange',visible)
        return () => {active=false;unsubscribe();window.removeEventListener('focus',visible);document.removeEventListener('visibilitychange',visible);window.removeEventListener('plugin-storage-failed',failed)}
    },[client])
    return <>
        {storageFailed && <p role="alert">本机存储失败，最新修改可能无法保存。</p>}
        {error ? <p role="alert">{error} <button onClick={()=>void client.navigate('settings.account')}>账号设置</button></p> :
            username ? <div className="feature-page" key={username}>{render(username)}</div> : <p role="status">正在读取账号…</p>}
    </>
}

export async function startPlugin(render: (client: PluginClient, username: string) => ReactNode) {
    const client = await connectPlugin()
    // Confirm the frame handshake before waiting for service calls.
    client.ready()
    const root = createRoot(document.getElementById('root')!)
    try {
        await loadStorage(client)
        root.render(<AccountPage client={client} render={username=>render(client,username)}/>)
    } catch (e) {root.render(<p role="alert">{e instanceof Error ? e.message : '插件数据加载失败。'}</p>)}
}
