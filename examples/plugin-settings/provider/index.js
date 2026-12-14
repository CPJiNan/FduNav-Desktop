import {connectPlugin} from '../../../src/plugin-sdk'

const labels = {
    unbound: '未绑定助手。', bound: '已绑定助手。',
    started: '已启动进程，尚未确认连接。', running: '进程正在运行，尚未确认连接。'
}
const output = document.querySelector('output')
const report = error => { output.textContent = error.message }
function show(result) {
    output.textContent = result.ok ? labels[result.status] : `${result.error}（${result.code}）`
}

connectPlugin().then(client => {
    client.ready()
    if (client.capabilities.settings) {
        const original = document.querySelector('#original')
        original.disabled = false
        original.onclick = () => client.settings.showOriginal().catch(report)
    }
    if (!client.capabilities.nativeHelper) {
        output.textContent = '当前宿主不支持唤醒本机助手。'
        return
    }
    const status = document.querySelector('#status')
    const wake = document.querySelector('#wake')
    status.disabled = false
    wake.disabled = false
    status.onclick = () => client.nativeHelper.status().then(show).catch(report)
    wake.onclick = () => client.nativeHelper.wake().then(show).catch(report)
})
