import assert from 'node:assert/strict'
import {test} from 'node:test'
import {browserPolicy, browserReadTarget} from '../src/main/network/browser-policy.ts'

const login = 'https://login.example.org'
const portal = 'https://portal.example.org'
const other = 'https://other.example.org'
const url = portal + '/list?page=1'
const {origins} = browserPolicy({url: login, allowedOrigins: [login, portal]}, [login, portal, other])

test('会话可读取同一窗口内其他已授权站点的文本', () => {
    assert.equal(browserReadTarget({url}, undefined, origins).href, url)
    const request = {url, method: 'GET', responseType: 'text', responseHeaders: ['Content-Type', 'Location']}
    assert.equal(browserReadTarget(request, undefined, origins).href, url)
})

test('仅清单授权、未列入窗口的站点不可读取', () => {
    for (const target of [other, portal + ':444', 'http://portal.example.org', 'https://user@portal.example.org',
        'https://portal.example.org.invalid', 'blob:' + portal + '/id']) {
        assert.throws(() => browserReadTarget({url: target}, undefined, origins), /超出插件授权范围/)
    }
})

test('通配清单只允许会话使用已具体列出的窗口源', () => {
    const site = 'https://elearning.fudan.edu.cn'
    const wildcard = 'https://*.fudan.edu.cn'
    const window = browserPolicy({url: site, allowedOrigins: [site, wildcard]}, [wildcard])
    assert.equal(browserReadTarget({url: site}, undefined, window.origins).origin, site)
    for (const other of [wildcard, 'https://mail.fudan.edu.cn']) {
        assert.throws(() => browserReadTarget({url: other}, undefined, window.origins), /超出插件授权范围/)
    }
})

test('禁止借用宿主登录窗口或混用宿主身份', () => {
    const site = 'https://elearning.fudan.edu.cn'
    const window = browserPolicy({url: site, allowedOrigins: [site], auth: 'fudan-uis'}, [site])
    assert.throws(() => browserReadTarget({url: site}, 'fudan-uis', window.origins), /宿主身份/)
    for (const auth of ['fudan-uis', 'campus-forum']) {
        assert.throws(() => browserReadTarget({url, auth}, undefined, origins), /宿主身份/)
    }
})

test('会话查询拒绝修改请求、附加凭据及读取其他响应头', () => {
    for (const options of [{method: 'POST'}, {method: 'HEAD'}, {body: ''}, {headers: {accept: 'text/html'}},
        {responseType: 'json'}, {responseType: 'dataUrl'}, {responseHeaders: ['Set-Cookie']},
        {responseHeaders: ['Access-Token']}, {responseHeaders: 'location'}]) {
        assert.throws(() => browserReadTarget({url, ...options}, undefined, origins), /GET 文本查询|响应头未获准/)
    }
})
