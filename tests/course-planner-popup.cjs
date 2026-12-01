// electron tests/course-planner-popup.cjs
const {app} = require('electron')
const {chromium} = require('playwright-core')
const {mkdtempSync} = require('node:fs')
const {join} = require('node:path')
const {tmpdir} = require('node:os')
const assert = require('node:assert/strict')
app.setPath('userData',mkdtempSync(join(tmpdir(),'planner-popup-')))

app.whenReady().then(async () => {
    const {readBrowserBatch} = await import('../src/main/course-planner-browser.ts')
    const browser = await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
    try {
        const context = await browser.newContext()
        const origin = 'https://xk.fudan.edu.cn'
        const entry = origin+'/course-selection/'
        const course = {id:22,course:{id:5,nameZh:'高等数学'},scheduleGroups:[]}
        const requests = []
        await context.route('**/*',async route => {
            const url = route.request().url()
            if (url === entry) return route.fulfill({contentType:'text/html; charset=utf-8',body:
                '<button onclick="window.open(\'/course-selection/batch\',\'cs-course-select-1\').location.reload()">开始选课</button>'})
            if (url === entry+'batch') return route.fulfill({contentType:'text/html',body:`<div id="app"></div>
                <script>document.querySelector('#app').__vue__={
                    $route:{params:{studentId:1,turnId:2}},$store:{getters:{studentId:1,token:'fixture',
                    options:{studentCode:'test',turn:{id:2,name:'batch'},semester:{id:3}}}}}</script>`})
            const path = new URL(url).pathname
            requests.push(path)
            if (path.endsWith('query-lesson/1/2')) return route.fulfill({json:{result:0,data:{lessons:[course]}}})
            if (path.endsWith('selected-lessons/2/1')) return route.fulfill({json:{result:0,data:[course]}})
            return route.abort()
        })
        const landing = await context.newPage()
        await landing.goto(entry)
        const started = readBrowserBatch(context,'test')
        await landing.getByRole('button',{name:'开始选课'}).click()
        const timer = setTimeout(()=>{void context.close()},10000)
        let batch
        try { batch = await started } finally { clearTimeout(timer) }
        assert.equal(landing.url(),entry)
        assert.equal(context.pages().length,2)
        assert.equal(batch.id,'3-2')
        assert.equal(batch.lessons[0].name,'高等数学')
        assert.deepEqual(batch.selected,batch.lessons)
        assert.equal(requests.length,2)
        console.log('Named popup opened, original tab retained, batch and selected lessons imported.')
    } finally { await browser.close() }
    app.exit(0)
}).catch(error=>{console.error(error);app.exit(1)})
