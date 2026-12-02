import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseStudyPlan, parseStudyStatus} from '../src/main/study-plan-parser.ts'
import {prioritizeCourses, selectionCredits, isRequiredCourse} from '../src/shared/course-planning.ts'

test('distinguishes passed, failed, in-progress and missing statuses', () => {
    for (const text of ['未通过', '未修', '未完成', '不及格', '不合格', '否']) assert.equal(parseStudyStatus(text), 'not-taken', text)
    for (const text of ['已通过', '已修', '已完成', '免修', '是']) assert.equal(parseStudyStatus(text), 'passed', text)
    for (const text of ['在修', '修读中', '已选']) assert.equal(parseStudyStatus(text), 'in-progress', text)
    for (const text of ['', '-', '待审核', '未知']) assert.equal(parseStudyStatus(text), 'unknown', text)
})

test('preserves missing credits and status without treating elective alternatives as requirements', () => {
    const plan = parseStudyPlan('课程代码\t课程名称\t学分\t课程性质\t修读状态\nCOMP100001\t必修课\t3\t必修\t未修\nCOMP100002\t选修课\t待定\t选修\t\nCOMP100003\t已修课\t2\t必修\t已通过', 'pasted')
    assert.equal(plan.courses[1].credits, null)
    assert.equal(plan.courses[1].status, 'unknown')
    assert.deepEqual(plan.requirements, [])
    assert.deepEqual(selectionCredits(plan.courses, ['COMP100001', 'COMP100001', 'COMP100002']), {known: 3, unknown: 1})
    assert.ok(plan.warnings.some(warning => warning.includes('暂不计算毕业学分缺口')))
})

test('expands merged module cells without shifting course identifiers', () => {
    const plan = parseStudyPlan(`<h2>个人培养方案</h2><table><tr><th>课程模块</th><th>课程代码</th><th>课程名称</th><th>学分</th><th>修读状态</th></tr>
        <tr><td rowspan="2">专业基础</td><td>COMP100001</td><td>程序设计</td><td>3</td><td>未修</td></tr>
        <tr><td>COMP100002</td><td>数据结构</td><td>3.5</td><td>在修</td></tr></table>`)
    assert.equal(plan.courses.length, 2)
    assert.equal(plan.courses[1].module, '专业基础')
    assert.equal(plan.courses[1].code, 'COMP100002')
    assert.equal(plan.courses[1].credits, 3.5)
    assert.equal(plan.courses[1].status, 'in-progress')
})

test('reads explicit module requirements without adding child requirements into totals', () => {
    const plan = parseStudyPlan(`<table><tr><th>模块名称</th><th>要求学分</th><th>已修学分</th></tr>
        <tr><td>总要求</td><td>140</td><td>90</td></tr><tr><td>专业选修</td><td>20</td><td>6</td></tr></table>
        <table><tr><th>课程代码</th><th>课程名称</th><th>学分</th></tr><tr><td>COMP100001</td><td>机器学习</td><td>3</td></tr></table>`)
    assert.deepEqual(plan.requirements, [{name: '总要求', required: 140, completed: 90}, {name: '专业选修', required: 20, completed: 6}])
    assert.equal(plan.courses.length, 1)
})

test('can switch from requirements to a course table in pasted data', () => {
    const plan = parseStudyPlan('模块名称\t要求学分\t已修学分\n专业选修\t20\t6\n课程代码\t课程名称\t学分\nCOMP100001\t机器学习\t3', 'pasted')
    assert.equal(plan.courses.length, 1)
    assert.equal(plan.requirements[0].required, 20)
})

test('deduplicates course codes and exposes conflicting credits and status', () => {
    const plan = parseStudyPlan('课程代码\t课程名称\t学分\t修读状态\nCOMP100001\t同一门课\t3\t已通过\nCOMP100001\t同一门课\t4\t未修', 'pasted')
    assert.equal(plan.courses.length, 1)
    assert.equal(plan.courses[0].status, 'unknown')
    assert.equal(plan.courses[0].credits, null)
    assert.ok(plan.warnings.some(warning => warning.includes('不同记录')))
})

test('prioritizes explicitly unfinished required courses and keeps unknown courses distinct', () => {
    const plan = parseStudyPlan('课程代码\t课程名称\t课程性质\t修读状态\nCOMP100001\t已完成必修\t必修\t已通过\nCOMP100002\t状态未知必修\t必修\t\nCOMP100003\t待修选修\t非必修\t未修\nCOMP100004\t待修必修\t必修\t未修', 'pasted')
    assert.equal(isRequiredCourse(plan.courses[2]), false)
    assert.deepEqual(prioritizeCourses(plan.courses).map(item => item.code), ['COMP100004', 'COMP100003', 'COMP100002', 'COMP100001'])
})

test('rejects login pages, prose and malformed tables without manufacturing a plan', () => {
    for (const input of ['<form>统一身份认证<input type="password"></form>', '<table><tr><td>课程代码</td><td>课程名称</td></tr></table>', '暂无数据']) assert.throws(() => parseStudyPlan(input))
    assert.throws(() => parseStudyPlan('x'.repeat(5_000_001)), /过大/)
})
