import {createHost} from '../src/shared/host'
import {ipcRenderer} from './bridge.mjs'

const invoke = (name, value) => ipcRenderer.invoke(name, value)
function listen(name, callback) {
    const handler = (_, value) => callback(value)
    ipcRenderer.on(name, handler)
    return () => ipcRenderer.removeListener(name, handler)
}

const storage = new Map()
Object.defineProperty(window, 'localStorage', {value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
    clear: () => storage.clear()
}})

window.fdunav = {
    host: createHost(invoke, listen),
    startup: () => invoke('plugins:get', true),
    widgets: {widget: false},
    listen: callback => listen('plugins:event', callback),
    request: async () => ({ok: false, error: '预览模式不运行外部插件'})
}
await import('../src/renderer/src/main.tsx')
