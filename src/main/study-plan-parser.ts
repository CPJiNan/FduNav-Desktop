import * as cheerio from 'cheerio'
import type {CreditRequirement, PlanCourse, StudyPlan, StudyStatus} from '../shared/course-planning.ts'
import {academicHomeUrl} from '../shared/course-planning.ts'

const clean = (value: string) => value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
const header = (value: string) => clean(value).replace(/[\s（()）:：*]/g, '')
const aliases = {
    code: /^(课程代码|课程编号|课程号|课程序号)$/,
    name: /^(课程名称|课程名|课程中文名)$/,
    credits: /^(学分|课程学分)$/,
    module: /^(课程模块|课程类别|课程分类|模块名称|课程组|所属模块)$/,
    nature: /^(课程性质|修读性质|课程属性|修读类型|必选修)$/,
    status: /^(修读状态|完成状态|课程状态|是否通过|是否完成|修读情况|完成情况)$/,
    term: /^(建议修读学期|建议学期|推荐学期|开课学期|修读学期|学期)$/,
    teachers: /^(教师|任课教师|授课教师)$/,
}

function credit(value: string): number | null {
    const match = clean(value).match(/^(\d+(?:\.\d+)?)\s*(?:学分)?$/)
    const number = match ? Number(match[1]) : NaN
    return Number.isFinite(number) && number >= 0 && number <= 1000 ? number : null
}
export function parseStudyStatus(value: string): StudyStatus {
    const text = clean(value)
    if (/未修|未完成|未通过|不通过|不及格|不合格|未获得|未达|待修|待选|重修|补考|^否$/.test(text)) return 'not-taken'
    if (/在修|修读中|正在修|已选|选课中/.test(text)) return 'in-progress'
    if (/已修|已完成|已通过|通过|及格|合格|已获得|已达|免修|^是$/.test(text)) return 'passed'
    return 'unknown'
}

/** Expand merged cells before mapping headers, otherwise rowspan shifts course codes. */
function htmlTables(html: string): {rows: string[][]; label: string}[] {
    const $ = cheerio.load(html)
    return $('table').toArray().map(table => {
        const rows: string[][] = []
        $(table).find('tr').filter((_index, row) => $(row).closest('table')[0] === table).each((rowIndex, row) => {
            rows[rowIndex] ??= []
            let col = 0
            $(row).children('th,td').each((_i, cell) => {
                while (rows[rowIndex][col] !== undefined) col++
                const width = Math.min(50, Math.max(1, Number($(cell).attr('colspan')) || 1))
                const height = Math.min(1000, Math.max(1, Number($(cell).attr('rowspan')) || 1))
                const text = clean($(cell).text())
                for (let y = rowIndex; y < rowIndex + height; y++) {
                    rows[y] ??= []
                    for (let x = col; x < col + width; x++) rows[y][x] = text
                }
                col += width
            })
        })
        const label = clean($(table).children('caption').text() || $(table).prevAll('h1,h2,h3,h4,h5,legend').first().text())
        return {rows, label}
    })
}

export function parseStudyPlan(input: string, source: StudyPlan['source'] = 'synced', sourceUrl = academicHomeUrl): StudyPlan {
    if (input.length > 5_000_000) throw new Error('培养方案内容过大，请分开导入。')
    const isHtml = source === 'synced'
    const tables = isHtml ? htmlTables(input) : [{rows: input.split(/\r?\n/).map(row => row.split('\t').map(clean)), label: ''}]
    const courses = new Map<string, PlanCourse>()
    const requirements: CreditRequirement[] = []
    let skipped = 0
    let conflicts = 0
    for (const {rows, label} of tables) {
        let columns: Partial<Record<keyof typeof aliases, number>> = {}
        let requirementColumns: {name: number; required: number; completed: number} | null = null
        let group = label
        for (const row of rows) {
            const cells = row.map(header)
            const next: typeof columns = {}
            for (const [key, pattern] of Object.entries(aliases)) {
                const index = cells.findIndex(cell => pattern.test(cell))
                if (index >= 0) next[key as keyof typeof aliases] = index
            }
            if (next.code !== undefined && next.name !== undefined) {columns = next; requirementColumns = null; continue}
            const required = cells.findIndex(cell => /^(要求学分|应修学分|最低学分|最低要求学分|规定学分)$/.test(cell))
            const name = cells.findIndex(cell => /^(模块|模块名称|课程类别|课程模块|课程组|类别|项目)$/.test(cell))
            if (required >= 0 && name >= 0 && next.code === undefined) {
                requirementColumns = {name, required, completed: cells.findIndex(cell => /^(已修学分|已获学分|获得学分|完成学分|实修学分)$/.test(cell))}
                columns = {}
                continue
            }
            if (requirementColumns) {
                const {name, required, completed} = requirementColumns
                const amount = credit(row[required] ?? '')
                if (amount !== null && row[name]) requirements.push({name: row[name], required: amount, completed: credit(row[completed] ?? '')})
                continue
            }
            if (columns.code === undefined || columns.name === undefined) continue
            const distinct = [...new Set(row.filter(Boolean))]
            if (distinct.length === 1) {group = distinct[0]; continue}
            const get = (key: keyof typeof aliases) => columns[key] === undefined ? '' : row[columns[key]!] ?? ''
            const code = get('code').trim()
            const nameText = get('name').trim()
            // Course identifiers must be explicit, never use row numbers as identities.
            if (!/^[A-Za-z][A-Za-z0-9._()/\-]{2,79}$/.test(code) || !nameText || nameText === code) {
                if (row.some(value => value.trim()) && !/合计|小计|总计/.test(row.join(' '))) skipped++
                continue
            }
            const item: PlanCourse = {
                code, name: nameText, module: get('module') || group || '未分类', credits: credit(get('credits')),
                nature: get('nature'), status: parseStudyStatus(get('status')),
                suggestedTerm: get('term'), teachers: get('teachers'),
            }
            const previous = courses.get(code)
            if (previous) {
                if (JSON.stringify(previous) !== JSON.stringify(item)) {
                    conflicts++
                    courses.set(code, {...previous,
                        status: previous.status === item.status ? item.status : 'unknown',
                        credits: previous.credits === item.credits ? item.credits : null,
                        module: [...new Set([previous.module, item.module])].join(' / '),
                    })
                }
            } else courses.set(code, item)
        }
    }
    if (!courses.size) throw new Error('未识别到培养方案课程表。请在教务系统打开个人培养方案，复制包含“课程代码、课程名称、学分”的表格后粘贴导入。')
    const list = [...courses.values()]
    const warnings = ['仅整理已读取的培养方案内容；选修替代、先修条件、当期开课及时间冲突请以教务系统为准。']
    if (list.some(course => course.status === 'unknown')) warnings.push('部分课程没有明确的修读状态，未计入已完成或未完成课程。')
    if (!requirements.length) warnings.push('未读取到明确的模块学分要求，暂不计算毕业学分缺口。')
    if (skipped) warnings.push(`有 ${skipped} 行无法识别，未计入课程清单。`)
    if (conflicts) warnings.push('同一课程代码存在不同记录；冲突的学分或修读状态已标为待核实，模块归属请在原方案核对。')
    return {title: '个人培养方案', sourceUrl, source, updatedAt: new Date().toISOString(), courses: list, requirements, warnings}
}
