import assert from 'node:assert/strict'
import test from 'node:test'
import {mergeItems, parseExtraction} from '../src/shared/daily-report.ts'

function item(id, changes = {}) {
    return {id, kind: 'event', title: '小组讨论', date: '2026-12-08', time: '14:00', end: '15:00',
        place: '图书馆', citations: [{label: id}], candidateIds: [id], ...changes}
}

test('同一安排合并来源并保留所有候选编号', () => {
    const original = item('mail')
    const [row] = mergeItems([original, item('notice')])
    assert.deepEqual(row.candidateIds, ['mail', 'notice'])
    assert.deepEqual(row.citations.map(c => c.label), ['mail', 'notice'])
    assert.equal(original.citations.length, 1)
})

test('已在日历的事项保留正式身份，时间重叠时显示冲突', () => {
    const rows = mergeItems([item('calendar', {candidateIds: [], event: {id: 'event'}}),
        item('mail'), item('other', {title: '实验课', time: '14:30'})])
    assert.equal(rows.length, 2)
    assert.deepEqual(rows[0].candidateIds, [])
    assert.ok(rows.every(row => row.conflict))
    assert.equal(rows[0].citations.length, 2)
})

test('单纯同名不合并，截止时间不占用日历时段', () => {
    const rows = mergeItems([item('a'), item('b', {date: '2026-12-09'}), item('c', {kind: 'todo'})])
    assert.equal(rows.length, 3)
    assert.ok(rows.every(row => !row.conflict))
})

test('仅确定日期时保持时间为空，拒绝没有原文依据的提取', () => {
    const body = '请于十二月十日前完成报名'
    const entry = {kind: 'todo', title: '完成报名', date: '2026-12-10', evidence: body}
    const [row] = parseExtraction([entry], {label: '学院通知'}, body)
    assert.equal(row.time, '')
    assert.throws(() => parseExtraction([{...entry, evidence: '18:00 截止'}], {label: '邮箱'}, body))
    assert.throws(() => parseExtraction([{...entry, date: '2026-02-30'}], {label: '邮箱'}, body))
})

test('来源给出的时间不同，分别保留证据并提示核对', () => {
    const rows = mergeItems([item('mail'), item('notice', {time:'16:00',end:'17:00'})])
    assert.equal(rows.length, 2)
    assert.ok(rows.every(row => row.sourceConflict && !row.conflict))
})
