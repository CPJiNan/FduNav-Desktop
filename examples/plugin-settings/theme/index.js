import {connectPlugin} from '../../../src/plugin-sdk'

const output = document.querySelector('output')
function region(selector) {
    const {x, y, width, height} = document.querySelector(selector).getBoundingClientRect()
    return {x, y, width, height}
}
const report = error => { output.textContent = error.message }
const route = 'settings.llm'

connectPlugin().then(client => {
    const mount = document.querySelector('#mount')
    const close = document.querySelector('#close')
    const open = document.querySelector('#open')
    document.querySelector('#manager').onclick = () => client.window.openPluginManager().catch(report)
    document.querySelector('#minimize').onclick = () => client.window.minimize().catch(report)
    document.querySelector('#quit').onclick = () => client.window.close().catch(report)
    const resize = new ResizeObserver(() => {
        const slot = region('main')
        if (!slot.width || !slot.height) return
        client.window.setDragRegions([region('strong')]).catch(report)
        if (!close.disabled) client.settings.setRegion(slot).catch(report)
    })
    resize.observe(document.querySelector('main'))
    resize.observe(document.querySelector('strong'))
    client.ready()
    if (!client.capabilities.settings) {
        output.textContent = '请更新宿主以使用设置插槽。'
        return
    }

    open.disabled = false
    open.onclick = () => client.settings.open(route).catch(report)
    const provider = client.state.settings?.find(item => item.route === route)
    if (!provider) {
        output.textContent = '请先在插件管理中启用 LLM 设置提供方。'
        return
    }
    const hint = `下方区域由宿主加载「${provider.pluginName}」。`
    output.textContent = hint
    mount.disabled = false
    mount.onclick = () => client.settings.mount(route, region('main')).then(() => {
        output.textContent = hint
        mount.disabled = true
        close.disabled = false
    }).catch(report)
    close.onclick = () => client.settings.close().then(() => {
        close.disabled = true
        mount.disabled = false
    }).catch(report)
})
