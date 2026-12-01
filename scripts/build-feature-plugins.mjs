import {build} from 'vite'
import react from '@vitejs/plugin-react'
import {copyFile, cp, readdir, readFile, writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const names = process.argv[2] ? [process.argv[2]] : ['treehole','course-planner']
if (names.some(name => !['treehole','course-planner'].includes(name))) throw new Error('Unknown feature plugin')
for (const name of names) {
    const source = join(root,'plugins',name)
    const output = join(root,'resources/feature-plugins',name)
    await build({configFile:false,root:source,base:'./',plugins:[react()],
        build:{outDir:output,emptyOutDir:true}})
    await copyFile(join(source,'plugin.json'),join(output,'plugin.json'))
    if (name === 'treehole') await cp(join(source,'resources'),output,{recursive:true})
    const hash = createHash('sha256')
    async function fingerprint(directory) {
        for (const item of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))) {
            const path = join(directory,item.name)
            hash.update(item.name)
            if (item.isDirectory()) await fingerprint(path)
            else hash.update(await readFile(path))
        }
    }
    await fingerprint(output)
    await writeFile(join(output,'build-id'),hash.digest('hex'))
}
