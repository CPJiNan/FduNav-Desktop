// Run with node --experimental-transform-types --test tests/input-validation.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import {load} from 'cheerio'
import {parseCampusCardBalance} from '../src/main/campus-card-parser.ts'
import {streamLlmWithTools} from '../src/main/llm-stream.ts'
import {sanitizeMailHtml} from '../src/main/mail-message.ts'
import {parseNoticeBody} from '../src/main/notice-body.ts'
import {pickResponseHeaders} from '../src/main/plugin-headers.ts'
import {checkedTarget, isHostPermission} from '../src/main/plugin-hosts.ts'
import {isStorageKey} from '../src/main/plugin-storage-key.ts'
import {asciiControl, c0Control, headerBreak, textControl, unsafeFileCharacter} from '../src/shared/control-characters.ts'
import {requestedReads} from '../src/shared/research-review.ts'

test('control characters are filtered according to the field', () => {
    for (let i = 0; i <= 255; i++) {
        const char = String.fromCharCode(i)
        assert.equal(c0Control.test(char), i < 32)
        assert.equal(asciiControl.test(char), i < 32 || i === 127)
        assert.equal(textControl.test(char), (i < 32 && ![9, 10, 13].includes(i)) || i === 127)
        assert.equal(headerBreak.test(char), [0, 10, 13].includes(i))
        assert.equal(unsafeFileCharacter.test(char), i < 32 || i === 47 || i === 92)
    }
    assert.equal(textControl.test('复旦📧'), false)
})

test('plugin storage, permissions and response headers respect their allowlists', () => {
    for (const key of ['__proto__', 'prototype', 'constructor', 'bad\0key']) assert.equal(isStorageKey(key), false)
    assert.equal(isStorageKey('toString'), true)
    assert.throws(() => checkedTarget('https://example.org/', ['toString']))
    const hosts = ['https://*.fudan.edu.cn']
    assert.equal(checkedTarget('https://a.fudan.edu.cn/', hosts).hostname, 'a.fudan.edu.cn')
    assert.throws(() => checkedTarget('https://a.fudan.edu.cn:8443/', hosts))
    assert.throws(() => checkedTarget('https://notfudan.edu.cn/', hosts))
    assert.equal(isHostPermission('https://-bad.example'), false)
    assert.deepEqual(pickResponseHeaders({'Content-Type': 'text/plain', 'Set-Cookie': 'private'},
        ['content-type', 'set-cookie']), {'content-type': 'text/plain'})
})

test('mail content keeps formatting while blocking active content and remote images', () => {
    const result = sanitizeMailHtml('<b>正文</b><script>run()</script><img src="https://example.org/i" onload="run()"><a href="javascript:run()">link</a>')
    assert.equal(result.remoteImagesBlocked, true)
    assert.match(result.html, /<b>正文<\/b>/)
    assert.doesNotMatch(result.html, /script|onload|run\(|example\.org/)
})

test('notice image CSS overrides attributes and zero-sized images are dropped', () => {
    const $ = load('<img src="a.jpg" width="2" style="width:23.5px; HEIGHT:34px"><img src="b.jpg" width="0">')
    const images = parseNoticeBody($('body').contents().toArray(), 'https://www.fudan.edu.cn/')
    assert.equal(images.length, 1)
    assert.equal(images[0].width, 23.5)
    assert.equal(images[0].height, 34)
})

test('campus card balance accepts grouped amounts and rejects malformed separators', () => {
    const balance = value => parseCampusCardBalance('<div class="custname">test</div><div class="payway-box-bottom-item"><p>' + value + '</p></div>')
    assert.equal(balance('￥1,234,567.8元'), '1234567.80')
    assert.equal(balance('CNY -99.12'), '-99.12')
    assert.equal(balance('10'), '10.00')
    for (const value of ['1,2', '1234,100', '1.123', '1,,234']) assert.throws(() => balance(value))
})

test('course group identifiers stay separate from campus post identifiers', () => {
    const reads = requestedReads('请读取课程组 ID #12、#13 和 ＃14 以及树洞 #25')
    assert.deepEqual([...reads.get('read_course_reviews')], ['12', '13', '14'])
    assert.deepEqual([...reads.get('read_campus_thread')], ['25'])
})

test('streamed tool calls reassemble fragments and reject incomplete responses', async () => {
    const connection = {baseUrl: 'https://example.org/v1', model: 'test', apiKey: '', responseLimitMiB: 1}
    const chunks = [
        {delta: {tool_calls: [{index: 0, id: '1', function: {name: 'list', arguments: '{'}}]}},
        {delta: {tool_calls: [{index: 0, id: '2', function: {name: '_events', arguments: '}'}}]}},
        {finish_reason: 'tool_calls'}
    ]
    const events = chunks.map(choice => 'data: ' + JSON.stringify({choices: [choice]}) + '\r\n\r\n').join('')
    const run = body => streamLlmWithTools(connection, [], [], new AbortController().signal, {
        request: async () => new Response(body, {headers: {'content-type': 'text/event-stream'}})
    })
    const result = await run(events + 'data: [DONE]\n\n')
    assert.deepEqual(result.tool_calls, [{id: '12', type: 'function', function: {name: 'list_events', arguments: '{}'}}])
    await assert.rejects(run(events), /连接中断/)
})
