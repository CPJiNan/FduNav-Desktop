import {createServer} from 'node:http'
import {connect, type Socket} from 'node:net'
import type {Session} from 'electron'
import {resolveTarget, type NetworkPolicy} from './network/service'

export async function bindBrowserNetwork(session: Session, targets: ReadonlyMap<string, NetworkPolicy>, check: () => void) {
    const sockets = new Set<Socket>()
    let closed = false
    const server = createServer((_request, response) => {
        response.writeHead(403).end()
    })
    const close = () => {
        closed = true
        for (const socket of sockets) socket.destroy()
        server.close()
    }
    server.on('connection', socket => {
        if (sockets.size >= 64) {
            socket.destroy();
            return
        }
        sockets.add(socket)
        socket.on('error', () => socket.destroy())
        socket.once('close', () => sockets.delete(socket))
        socket.setTimeout(60000, () => socket.destroy())
    })
    server.on('connect', (request, client, head) => {
        const openTunnel = async () => {
            check()
            const authority = request.url ?? ''
            if (!/^[a-z0-9.-]+:[0-9]{1,5}$/.test(authority)) throw new Error('Invalid CONNECT authority')
            const url = new URL('https://' + authority)
            const policy = targets.get(url.origin)
            if (!policy) throw new Error('Origin not authorized')
            const target = await resolveTarget(url, AbortSignal.timeout(15000), policy)
            if (closed || client.destroyed) return
            check()
            const remote = connect(Number(url.port || 443), target)
            client.once('close', () => remote.destroy())
            remote.once('close', () => client.destroy())
            remote.once('error', () => client.destroy())
            remote.once('connect', () => {
                if (client.destroyed || closed) {
                    remote.destroy();
                    return
                }
                client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
                if (head.length) remote.write(head)
                client.pipe(remote).pipe(client)
            })
        }
        void openTunnel().catch((error: unknown) => {
            if (closed || client.destroyed) return
            console.warn('Plugin CONNECT failed', error instanceof Error ? error.message : 'Connection rejected')
            client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        })
    })
    try {
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject)
            server.listen(0, '127.0.0.1', resolve)
        })
        const address = server.address()
        if (!address || typeof address === 'string') throw new Error('浏览器代理启动失败')
        await session.setProxy({
            mode: 'fixed_servers',
            proxyRules: 'http://127.0.0.1:' + address.port,
            proxyBypassRules: '<-loopback>'
        })
        return close
    } catch (error) {
        close();
        throw error
    }
}
