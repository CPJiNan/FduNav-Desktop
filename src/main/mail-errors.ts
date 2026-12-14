import {isFudanCloudMail, type MailConnection} from '../shared/mail'

export class MailError extends Error {
    constructor(public code: 'invalid_args' | 'forbidden' | 'transient' | 'not_found' | 'send_unknown', message: string) {
        super(message);
        this.name = 'MailError'
    }
}

interface MailFailure {
    authenticationFailed?: boolean
    code?: unknown
    originalCode?: unknown
    responseText?: unknown
    responseStatus?: unknown
    serverResponseCode?: unknown
    response?: unknown
    responseCode?: unknown
}

function authError(v: MailFailure, action: string, connection?: MailConnection | null) {
    const text = typeof v.responseText === 'string' ? v.responseText : v.response
    const reply = typeof text === 'string' ? text.slice(0, 8192) : ''
    const imap = v.responseStatus === 'NO' || v.responseStatus === 'BAD' ? v.responseStatus : ''
    const serverCode = typeof v.serverResponseCode === 'string' &&
        /^(?:AUTHENTICATIONFAILED|AUTHORIZATIONFAILED|CONTACTADMIN|EXPIRED|UNAVAILABLE|PRIVACYREQUIRED)$/.test(v.serverResponseCode)
        ? v.serverResponseCode : ''
    const smtp = typeof v.responseCode === 'number' && Number.isInteger(v.responseCode) &&
        v.responseCode >= 400 && v.responseCode <= 599 ? String(v.responseCode) : ''
    const status = smtp || [imap, serverCode].filter(Boolean).join(' ')
    const failure = action + '时认证失败' + (status ? `（${status}）` : '') + '。'
    if (v.code === 'ETHROTTLE' || /too many (?:login |authentication )?(?:attempts|connections)|rate[ -]?limit|登录过于频繁/i.test(reply)) {
        return new MailError('transient', failure + '登录尝试过于频繁，请稍后再试。')
    }
    if (smtp.startsWith('4') || serverCode === 'UNAVAILABLE') {
        return new MailError('transient', failure + '服务器暂时无法验证登录，请稍后再试。')
    }
    let reason = '请确认已开启客户端服务，并核对登录账号和密码或授权码。'
    if (serverCode === 'CONTACTADMIN' || /contact.{0,24}admin|联系.{0,12}管理员/i.test(reply)) reason = '服务器要求联系邮箱管理员，请核查客户端访问权限。'
    else if (/(?:IMAP|SMTP|protocol).{0,24}(?:disabled|not enabled|closed|未开启|关闭)/i.test(reply)) reason = '请在网页版邮箱设置中开启对应的客户端服务。'
    else if (imap === 'BAD' || smtp === '504') reason = '服务器拒绝了认证命令，请检查服务器地址及支持的认证方式。'
    else if (connection && isFudanCloudMail(connection)) reason = '请核对完整的复旦云邮箱登录地址及客户端访问权限。开启安全登录后请使用该邮箱的客户端专用密码。'
    return new MailError('forbidden', failure + reason)
}

export function safeMailError(error: unknown, action = '访问邮箱', connection?: MailConnection | null): MailError {
    if (error instanceof MailError) return error
    const v = (error ?? {}) as MailFailure
    const transportCode = typeof v.code === 'string' ? v.code : ''
    if (v.authenticationFailed || /^(?:EAUTH|ENOAUTH|AUTHENTICATIONFAILED|AUTHORIZATIONFAILED|LOGINFAILED)$/.test(transportCode)) {
        return authError(v, action, connection)
    }
    const code = typeof v.originalCode === 'string' && /^(?:ESOCKET|ECONNECTION|EDNS|ETLS)$/.test(transportCode)
        ? v.originalCode : transportCode
    if (/^(?:ECONNRESET|EPIPE)$/.test(code)) return new MailError('transient', action + '时连接被中断（' + code + '）。请检查网络或代理是否能访问邮箱服务器。')
    if (/^(?:ETIMEDOUT|ETIMEOUT|ESOCKETTIMEDOUT|CONNECT_TIMEOUT|GREETING_TIMEOUT)$/.test(code)) return new MailError('transient', action + '超时（' + code + '）。请检查网络或代理是否能访问邮箱服务器。')
    if (/^(?:ENOTFOUND|EAI_AGAIN|EDNS)$/.test(code)) return new MailError('transient', action + '失败：无法解析服务器地址（' + code + '）。请检查网络和服务器地址。')
    if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return new MailError('forbidden', action + '失败。证书与填写的域名不匹配，请检查服务器地址。')
    if (/^(?:SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID)$/.test(code))
        return new MailError('forbidden', action + '时安全连接验证失败，请检查杀毒软件或代理工具。')

    if (/CERT|TLS|SSL|SELF_SIGNED/i.test(code)) return new MailError('forbidden', action + '时安全连接验证失败，请检查服务器地址和系统时间。')
    return new MailError('transient', action + '失败，请检查网络和服务器设置后重试。')
}
