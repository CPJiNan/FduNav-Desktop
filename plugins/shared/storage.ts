import type {PluginClient} from '../../src/plugin-sdk'

let values: Record<string, string> = {}
let client: PluginClient
let pending = Promise.resolve()

export async function loadStorage(connection: PluginClient) {
    client = connection
    values = await client.storage.read()
}

export const storage = {
    getItem(key: string) { return Object.hasOwn(values,key) ? values[key] : null },
    setItem(key: string, value: string) {
        values[key] = value
        pending = pending.then(() => client.storage.write(key,value)).catch(() => {
            window.dispatchEvent(new Event('plugin-storage-failed'))
        })
    }
}
