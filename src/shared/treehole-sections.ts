import type {ForumPost} from './treehole'

// Match the opening post and author-supplied tags. Replies may discuss another subject.
export const treeholeSections = {
    romance: {name: '恋爱交流', rule: /恋爱|脱单|征友|找对象|crush|分手|暗恋|异地恋|表白|男朋友|女朋友/i},
    exams: {name: '考试复习', rule: /考试|期末|期中|复习|挂科|出分|查成绩/},
    courses: {name: '选课', rule: /选课|抢课|退课|补选|抽签选|捞课|选修课/},
    fitness: {name: '体测与刷锻', rule: /体测|体质测试|体质健康测试|刷锻|课外锻炼/},
    attendance: {name: '代课代签', rule: /代课|代上课|代听课|代签|代签到/},
    materials: {name: '资料交换', rule: /收资料|求资料|出资料|资料分享|分享资料|复习资料|求.{0,6}(?:笔记|真题|往年卷)|(?:出|收).{0,4}(?:往年卷|历年卷)/},
} as const
export type TreeholeSection = keyof typeof treeholeSections
export type SectionChoice = TreeholeSection | `custom:${string}`
export function isCustomSection(section: SectionChoice): section is `custom:${string}` {
    return section.startsWith('custom:')
}
export const normalizeSectionName = (name: string) => name.normalize('NFKC').trim().toLowerCase()

export function inTreeholeSection(post: ForumPost, section: TreeholeSection) {
    const body = post.first?.text.trim() ?? ''
    const readable = /^已折叠[：:]|^该楼层已删除$/.test(body) ? '' : body
    const rule = treeholeSections[section].rule
    return rule.test(readable) || post.tags.some(tag => rule.test(tag))
}
