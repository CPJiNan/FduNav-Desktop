import type {Transport} from './connection'

export function portTransport(port: MessagePort): Transport {
    return {
        postMessage: value => port.postMessage(value),
        close: () => port.close(),
        listen(receive, close) {
            port.onmessage = event => receive(event.data)
            port.onmessageerror = close
            port.addEventListener('close', close)
            port.start()
        }
    }
}
