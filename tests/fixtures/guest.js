import {connectPlugin} from '../../src/plugin-sdk'

const surfaces = new Map([
    ['test.skin', ['app']],
    ['test.provider', ['settings.llm']],
    ['test.widget', ['widget.entry', 'plugin.info']],
    ['test.worker', ['operations']]
])

function matchesFixture(data) {
    return data?.type === 'fdunav:connect' && data.apiVersion === 1 &&
        location.protocol === 'fdunav-plugin:' && data.pluginId === location.hostname &&
        surfaces.get(data.pluginId)?.includes(data.surface)
}

function hasLocalParent() {
    return window.parent !== window &&
        location.ancestorOrigins.length === 1 && location.ancestorOrigins[0] === 'file://'
}

function handshake(event) {
    // Electron serializes a file: sender as "null" in postMessage. Require the single local parent as well.
    if (event.origin !== 'null' || event.source !== window.parent || !event.isTrusted || !hasLocalParent() ||
        !matchesFixture(event.data) || event.ports.length !== 1 || !(event.ports[0] instanceof MessagePort)) {
        // Prevent a rejected message from reaching the SDK's own listener.
        event.stopImmediatePropagation()
        return
    }
    window.removeEventListener('message', handshake, true)
    const [port] = event.ports
    window.disconnect = () => port.close()
    window.extraArgs = () => new Promise(resolve => {
        const id = Number.MAX_SAFE_INTEGER
        function receive({data}) {
            if (data.type !== 'result' || data.id !== id) return
            port.removeEventListener('message', receive)
            resolve(data.ok ? data.value : {rejected: true})
        }
        port.addEventListener('message', receive)
        port.postMessage({type: 'request', method: 'nativeHelper', args: ['wake', {path: 'invalid'}], id})
    })
}

// Exercise the actual SDK, plus a malformed wire request the SDK cannot express.
window.addEventListener('message', handshake, true)

connectPlugin().then(client => {
    const button = document.querySelector('button')
    button.onclick = async event => {
        window.trusted = event.isTrusted
        window.result = await (window.action ? window.action() : client.nativeHelper.wake())
    }
    client.ready()
    window.client = client
})
