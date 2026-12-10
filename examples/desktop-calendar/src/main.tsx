import {useEffect, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {connectPlugin, type PluginClient, type WidgetState} from '../../../src/plugin-sdk'
import {DesktopCalendar} from './DesktopCalendar'
import {createCalendarAPI} from './api'
import '../../../src/renderer/src/styles/base.css'

function ControlPage({client}: {client: PluginClient}) {
    const [state, setState] = useState<WidgetState | null>(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const refresh = () => void client.widgets.list().then(values => setState(values.find(value => value.id === 'calendar') ?? null))
        .catch(error => setError(String(error)))
    useEffect(() => {
        refresh()
        let closed = false
        let unsubscribe: (() => void) | undefined
        void client.widgets.onChanged(value => {if (!closed && value.id === 'calendar') setState(value)})
            .then(cleanup => closed ? cleanup() : unsubscribe = cleanup)
        return () => {closed = true; unsubscribe?.()}
    }, [client])
    async function run(action: () => Promise<WidgetState>) {
        setBusy(true)
        setError('')
        try {setState(await action())}
        catch (error) {setError(error instanceof Error ? error.message : '操作失败。')}
        finally {setBusy(false)}
    }
    return <main style={{maxWidth: 600, padding: 22}}>
        <h2>桌面日历</h2>
        <p>独立的半透明日历组件，使用 FduNav 日程、待办和模型生成服务。</p>
        <p>{state?.visible ? '已显示' : '未显示'} · {state?.locked ? '已锁定' : '可编辑'}</p>
        <div style={{display: 'flex', gap: 8, flexWrap: 'wrap'}}>
            <button type="button" disabled={busy} onClick={() => void run(() => client.widgets.open('calendar'))}>打开日历</button>
            <button type="button" disabled={busy || !!state?.visible} onClick={() => void run(() => client.widgets.show('calendar'))}>显示</button>
            <button type="button" disabled={busy || !!state?.locked} onClick={() => void run(() => client.widgets.hide('calendar'))}>隐藏</button>
            <button type="button" disabled={busy || !!state?.locked} onClick={() => void run(() => client.widgets.close('calendar'))}>关闭</button>
            <button type="button" disabled={busy} onClick={() => void run(() => client.widgets.setLocked('calendar', !state?.locked))}>
                {state?.locked ? '解锁' : '锁定'}</button>
        </div>
        {state && <p><label><input type="checkbox" checked={state.alwaysOnTop} disabled={busy || state.locked}
            onChange={event => void run(() => client.widgets.setAlwaysOnTop('calendar', event.target.checked))}/> 始终置顶</label></p>}
        {state && <form key={JSON.stringify(state.bounds)} onSubmit={event => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const bounds = {x: Number(form.get('x')), y: Number(form.get('y')),
                width: Number(form.get('width')), height: Number(form.get('height'))}
            void run(() => client.widgets.setBounds('calendar', bounds))
        }}>
            <h3>窗口位置与尺寸</h3>
            <div style={{display: 'flex', flexWrap: 'wrap', gap: 10}}>
                {(['x', 'y', 'width', 'height'] as const).map((field, index) => <label key={field}>
                    {['横坐标', '纵坐标', '宽度', '高度'][index]} <input name={field} type="number" step={1}
                        defaultValue={state.bounds[field]} disabled={busy || state.locked} style={{width: 90}} required/>
                </label>)}
            </div>
            <button type="submit" disabled={busy || state.locked} style={{marginTop: 10}}>应用</button>
        </form>}
        {error && <p role="alert">{error}</p>}
        <p>锁定后可通过 FduNav 托盘菜单解锁。</p>
    </main>
}

void connectPlugin().then(client => {
    const root = createRoot(document.getElementById('root')!)
    if (client.surface.startsWith('widget.')) {
        document.documentElement.classList.add('desktop-calendar-root')
        const api = createCalendarAPI(client)
        root.render(<DesktopCalendar api={api}/>)
        const regions = () => void client.widgets.setDragRegions([{
            x: 52, y: 0, width: Math.max(1, window.innerWidth - 220), height: 46
        }]).catch(() => undefined)
        const update = (state: WidgetState) => {if (state.id === 'calendar' && !state.locked && state.visible) regions()}
        void client.widgets.onChanged(update)
        void client.widgets.getState('calendar').then(update)
        window.addEventListener('resize', regions)
    } else root.render(<ControlPage client={client}/>)
    client.ready()
})
