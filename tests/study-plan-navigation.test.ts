import {test} from 'node:test'
import assert from 'node:assert/strict'
import {isStudyPlanPage, studyPlanNavigationScript} from '../src/main/study-plan-navigation.ts'
import {runInNewContext} from 'node:vm'

test('does not misidentify portal menus or course tables as a personal plan', () => {
    assert.equal(isStudyPlanPage({url: 'https://fdjwgl.fudan.edu.cn/student/home', html: '<title>首页</title><nav>个人培养方案</nav><table><tr><th>课程代码</th><th>课程名称</th></tr></table>'}, false), false)
    assert.equal(isStudyPlanPage({url: 'https://example.com/study-plan', html: '<h1>个人培养方案</h1>'}, true), false)
})

test('recognizes direct plan pages and headingless iframe course tables after entry opens', () => {
    assert.equal(isStudyPlanPage({url: 'https://fdjwgl.fudan.edu.cn/student/home', html: '<title>个人培养方案</title>'}, false), true)
    assert.equal(isStudyPlanPage({url: 'https://fdjwgl.fudan.edu.cn/student/tab/42', html: '<table><tr><th>课程代码</th><th>课程名称</th><th>建议修读学期</th></tr></table>'}, true), true)
})

function fixture() {
    let menuVisible = false
    let entryClicks = 0
    const make = (text: string, attrs: Record<string, string> = {}, visible = () => true) => ({
        textContent: text, children: [], id: '', getAttribute: (name: string) => attrs[name] ?? null,
        closest: () => null, getClientRects: () => visible() ? [1] : [], click: () => {},
    })
    const menu = make('\uf0c9 菜单')
    menu.click = () => {menuVisible = true}
    const entry = make('\ue123 个人\n培养方案 查询', {}, () => menuVisible)
    entry.click = () => {entryClicks++}
    const context = {
        location: {href: 'https://fdjwgl.fudan.edu.cn/student/home'}, URL,
        getComputedStyle: () => ({visibility: 'visible'}),
        document: {querySelectorAll: (selector: string) => selector.startsWith('#e-top-menu') ? [menu] : [menu, entry], querySelector: () => null},
    }
    return {context, clicks: () => entryClicks}
}

test('expands the portal menu before finding an entry with icons, whitespace and a suffix', () => {
    const app = fixture()
    const first = runInNewContext(studyPlanNavigationScript([]), app.context)
    assert.equal(first.kind, 'menu')
    const second = runInNewContext(studyPlanNavigationScript([first.key]), app.context)
    assert.equal(second.kind, 'entry')
    assert.equal(app.clicks(), 1)
    assert.equal(runInNewContext(studyPlanNavigationScript([first.key, second.key]), app.context), null)
})

test('does not follow a plan-labelled link to another origin', () => {
    const app = fixture()
    const external = {textContent: '个人培养方案', children: [], getAttribute: (name: string) => name === 'href' ? 'https://example.com/plan' : null,
        closest: () => null, getClientRects: () => [1], click: () => {throw new Error('must not click')}}
    app.context.document.querySelectorAll = () => [external] as never
    assert.equal(runInNewContext(studyPlanNavigationScript([]), app.context), null)
})
