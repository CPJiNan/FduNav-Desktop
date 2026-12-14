// From the repository root: node examples/plugin-settings/build.mjs
import {copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {build} from 'vite'

export async function buildExamples(destination) {
    for (const name of ['theme', 'provider']) {
        const root = join(import.meta.dirname, name)
        const outDir = join(destination, name)
        await build({root, base: './', configFile: false, logLevel: 'warn', build: {outDir, emptyOutDir: true}})
        copyFileSync(join(root, 'plugin.json'), join(outDir, 'plugin.json'))
    }
}

if (process.argv[1] === import.meta.filename) await buildExamples(join(import.meta.dirname, 'dist'))
