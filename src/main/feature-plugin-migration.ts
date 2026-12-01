import {readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import type {PluginStore} from './plugin-store'

export async function migrateFeaturePlugins(store: PluginStore, source: string, profile: string) {
    const marker = join(profile,'feature-plugins-migrated.json')
    let previous: Record<string,string> = {}
    try { previous=JSON.parse(await readFile(marker,'utf8')) }
    catch (e) {if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e}
    for (const name of ['treehole','course-planner']) {
        const directory = join(source,name), id = 'local.fdunav.'+name
        const build = (await readFile(join(directory,'build-id'),'utf8')).trim()
        const installed = store.snapshot(false).installed.find(item=>item.manifest.id===id)
        if ((!previous[id] || installed) && previous[id] !== build) {
            await store.installDirectory(directory)
            if (!installed) await store.setEnabled(id,true)
        }
        previous[id] = build
    }
    await writeFile(marker,JSON.stringify(previous))
}
