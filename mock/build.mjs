import {build} from 'vite'
import {readFile, mkdir, writeFile} from 'node:fs/promises'
import config from './vite.config.mjs'

const page = await readFile('mock/app.html', 'utf8')
const entry = page.match(/<script type="module" src="\/(.*?)"><\/script>/)
if (!entry) throw new Error('找不到预览入口')
const result = await build({
    ...config, configFile: false, base: './',
    build: {
        write: false, cssCodeSplit: false, assetsInlineLimit: () => true, target: 'es2022',
        rolldownOptions: {input: entry[1], output: {codeSplitting: false}}
    }
})
const js = result.output.find(file => file.isEntry).code
const css = result.output.find(file => file.fileName.endsWith('.css')).source
const content = page.replace(entry[0], () =>
    '<style>' + css + '</style><script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>')
const html = (await readFile('mock/index.html','utf8')).replace('<main>', () =>
    '<template id="offline">' + content.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</template><main>')
await mkdir('mock/dist', {recursive:true})
await writeFile('mock/dist/index.html', html)
