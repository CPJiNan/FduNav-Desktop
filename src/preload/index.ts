import {contextBridge, ipcRenderer, type IpcRendererEvent} from 'electron'
import type {WindowControlsAPI} from '../shared/plugins'
import type {PluginWidgetBridge} from '../shared/plugin-widgets'
import {createHost} from '../shared/host'
import type {DesktopBridge} from '../shared/desktop'

function on(channel: string, callback: (value: unknown) => void) {
    const listener = (_event: IpcRendererEvent, value: unknown) => callback(value)
    ipcRenderer.on(channel, listener)
    return () => {
        ipcRenderer.removeListener(channel, listener)
    }
}

const widgets: PluginWidgetBridge = {
    widget: process.argv.includes('--fdunav-plugin-widget'),
    context: () => ipcRenderer.invoke('plugins:widget-context'),
    onChanged: callback => on('plugins:widget-changed', value => callback(value as import('../shared/plugin-widgets').WidgetState))
}

const windowControls: WindowControlsAPI = {
    minimize: () => {
        ipcRenderer.send('window:minimize');
    },
    toggleMaximize: () => {
        ipcRenderer.send('window:toggle-maximize');
    },
    close: () => {
        ipcRenderer.send('window:close');
    },
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
    onMaximizedChanged: (callback: (maximized: boolean) => void) => {
        const listener = (_event: IpcRendererEvent, maximized: boolean) => {
            callback(maximized);
        }
        ipcRenderer.on('window:maximized-changed', listener)
        return () => ipcRenderer.removeListener('window:maximized-changed', listener)
    },
}

contextBridge.exposeInMainWorld('fdunav', {
    startup: () => ipcRenderer.invoke('plugins:get', true),
    host: createHost((channel, input) => ipcRenderer.invoke(channel, input), on),
    window: windowControls,
    widgets,
    request: input => ipcRenderer.invoke('plugins:request', input),
    listen: callback => on('plugins:event', data => callback(data as import('../shared/desktop').PluginMessage))
} satisfies DesktopBridge)
