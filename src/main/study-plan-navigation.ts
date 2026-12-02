import * as cheerio from 'cheerio'

export interface StudyPlanPage {
    url: string
    html: string
}

export function isStudyPlanPage(page: StudyPlanPage, entryOpened: boolean): boolean {
    const url = new URL(page.url)
    if (url.origin !== 'https://fdjwgl.fudan.edu.cn') return false
    const $ = cheerio.load(page.html)
    $('script,style,nav,aside,#e-top-menu,#toolbarTabView').remove()
    const title = $('title,h1,h2,h3,h4,.panel-heading,.card-header,.content-header,.breadcrumb,caption').text()
    const named = /个人培养|我的培养|培养方案|培养计划|学业完成|毕业审核/.test(title) ||
        /(?:program|study-plan|train-plan|cultivat|graduation|audit)/i.test(url.pathname + url.hash)
    // A portal menu mentioning the plan is not evidence that a course table is the plan.
    // After opening its entry, the tab's iframe may have no heading or descriptive URL.
    return named || (entryOpened && $('table').toArray().some(table => {
        const text = $(table).find('th,thead td').text() || $(table).find('tr').first().text()
        return /课程(?:代码|编号|号)/.test(text) && /课程名/.test(text) && /修读|完成|建议|应修/.test(text)
    }))
}

export const studyPlanSnapshotScript = '({url: location.href, html: document.documentElement.outerHTML})'

/** One bounded navigation step per observation, including lazily rendered portal menus. */
export function studyPlanNavigationScript(attempted: string[]): string {
    return String.raw`(() => {
        const attempted = new Set(${JSON.stringify(attempted)})
        const normalize = value => (value || '').replace(/[\s\u200b-\u200f\ufeff\ue000-\uf8ff]/g, '')
        const visible = element => !element.closest('[hidden],[aria-hidden="true"]') &&
            getComputedStyle(element).visibility !== 'hidden' && element.getClientRects().length > 0
        const label = element => normalize(element.getAttribute('title') || element.getAttribute('aria-label') || element.textContent)
        const key = (kind, element) => location.href + '|' + kind + '|' + label(element) + '|' +
            (element.getAttribute('href') || element.getAttribute('data-href') || element.id || '')
        const allowed = element => {
            const href = element.getAttribute('href') || element.getAttribute('data-href')
            if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return true
            try {return new URL(href, location.href).origin === 'https://fdjwgl.fudan.edu.cn'} catch {return false}
        }
        const click = (kind, element) => {
            const id = key(kind, element)
            if (attempted.has(id) || !allowed(element)) return null
            element.click()
            return {kind, key: id}
        }
        const planName = /^(?:(?:我的|个人|学生)?培养(?:方案|计划)(?:查询|查看|完成情况|执行情况|修读情况)?|(?:个人)?学业完成情况|毕业审核)$/
        const elements = [...document.querySelectorAll('a,button,[role="menuitem"],[role="button"],[onclick],[data-href],li,span,div')]
        const entries = elements.filter(element => visible(element) && label(element).length <= 32 && planName.test(label(element)))
            .sort((a, b) => (/个人|我的/.test(label(b)) ? 1 : 0) - (/个人|我的/.test(label(a)) ? 1 : 0) ||
                (a.children.length - b.children.length))
        for (const entry of entries) {
            // Icons and text may be spans inside a link or a clickable menu card.
            const target = entry.closest('a,button,[role="menuitem"],[role="button"],[onclick],[data-href]') || entry
            const result = click('entry', target)
            if (result) return result
        }
        const menus = [...document.querySelectorAll('#e-top-menu button,#e-top-menu a,[aria-controls],[data-toggle="dropdown"],button,a')]
            .filter(element => visible(element) && /^(菜单|全部菜单|功能菜单|教学管理|学业管理|培养管理|我的学业)$/.test(label(element)))
        for (const menu of menus) {
            // Never toggle an already expanded menu closed while waiting for its contents.
            if (menu.getAttribute('aria-expanded') === 'true') continue
            const result = click('menu', menu)
            if (result) return result
        }
        const search = document.querySelector('#menu-search input,input[placeholder="菜单搜索"],input[aria-label="菜单搜索"]')
        if (search && visible(search)) {
            const id = location.href + '|search'
            if (!attempted.has(id)) {
                const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
                setter.call(search, '培养')
                search.dispatchEvent(new Event('input', {bubbles: true}))
                search.dispatchEvent(new Event('change', {bubbles: true}))
                search.dispatchEvent(new KeyboardEvent('keyup', {key: '养', bubbles: true}))
                return {kind: 'search', key: id}
            }
        }
        return null
    })()`
}
