import {connectPlugin} from '../../src/plugin-sdk'

// Exercise the actual SDK, plus a malformed wire request the SDK cannot express.
window.addEventListener('message', ({data, ports: [port]}) => {
    if (data?.type !== 'fdunav:connect' || !port) return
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
})

connectPlugin().then(client => {
    const button = document.querySelector('button')
    button.onclick = async event => {
        window.trusted = event.isTrusted
        window.result = await (window.action ? window.action() : client.nativeHelper.wake())
    }
    client.ready()
    window.client = client
})
