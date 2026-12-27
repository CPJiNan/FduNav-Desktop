import type {IconName} from '../../shared/plugins'
import {Icon} from './Icon'

const shapes: Partial<Record<IconName, string>> = {
    dashboard: 'M2 11Q1 10 3 8L10 2Q12 0 14 2L21 8Q23 10 22 11H20V19Q20 22 17 22H14V15Q14 13 12 13Q10 13 10 15V22H7Q4 22 4 19V11Z',
    news: 'M3 5Q3 2 6 2H15Q18 2 18 5V18Q18 20 19 20Q20 20 20 18V7H21Q23 7 23 9V18Q23 22 19 22H6Q3 22 3 19ZM7 7V10H14V7ZM7 13V15H14V13ZM7 17V19H12V17Z',
    notices: 'M4 10Q4 4 10 3Q12 -1 14 3Q20 4 20 10L22 15Q23 18 20 18H4Q1 18 2 15ZM8 20H16Q15 23 12 23Q9 23 8 20ZM7 10Q7 11 8 11Q9 11 9 10Q9 8 11 7Q12 5 10 5Q7 6 7 10Z',
    chat: 'M1 11Q1 2 12 2Q23 2 23 11Q23 20 12 20H9L4 23V18Q1 16 1 11ZM5 11a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M10.5 11a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M16 11a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
    mail: 'M1 7Q1 4 4 4H20Q23 4 23 7V17Q23 20 20 20H4Q1 20 1 17ZM4 7V9.5L12 15L20 9.5V7L12 12Z',
    calendar: 'M2 7Q2 4 5 4H6V2H9V4H15V2H18V4H19Q22 4 22 7V19Q22 22 19 22H5Q2 22 2 19ZM6 9V11H18V9ZM6 14V17H10V14ZM13 14V17H17V14Z',
    todo: 'M5 4H7Q7 1 10 1H14Q17 1 17 4H19Q22 4 22 8V18Q22 22 18 22H6Q2 22 2 18V8Q2 4 5 4ZM6 13L11 18L19 9L17 7L11 14L8 11Z',
    book: 'M1 4Q6 2 11 5V22Q6 19 1 21ZM23 4Q18 2 13 5V22Q18 19 23 21Z',
    card: 'M1 7Q1 4 4 4H20Q23 4 23 7V8H1ZM1 11H23V17Q23 20 20 20H4Q1 20 1 17ZM5 14V16H11V14Z',
    compass: 'M12 1A11 11 0 1 1 12 23A11 11 0 1 1 12 1ZM6 18L10 10L18 6L14 14ZM10.5 12a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
    more: 'M2 6Q2 2 6 2H8Q11 2 11 6V8Q11 11 8 11H6Q2 11 2 8ZM14 3L17 1Q18 0 19 1L23 5Q24 6 23 7L19 11Q18 12 17 11L13 7Q12 6 14 3ZM2 16Q2 13 6 13H8Q11 13 11 16V19Q11 22 8 22H6Q2 22 2 19ZM13 16Q13 13 16 13H19Q22 13 22 16V19Q22 22 19 22H16Q13 22 13 19Z'
}

export function CampusIcon({name}: {name: IconName}) {
    const path = shapes[name]
    if (!path) return <Icon name={name}/>
    return <svg className="icon campus-icon" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" fillRule="evenodd" stroke="none" d={path}/>
    </svg>
}

export function CampusEmpty() {
    return <svg className="campus-empty" viewBox="0 0 128 100" aria-hidden="true">
        <ellipse cx="65" cy="86" rx="50" ry="7" fill="#91bfff"/>
        <g stroke="#29303b" strokeWidth="1.6" strokeLinejoin="round">
            <path d="M24 49L89 42L106 51L93 77L27 74Z" fill="#6898df"/>
            <path d="M42 58Q24 21 58 12Q85 6 94 39L105 46L92 48Q90 69 58 74Z" fill="#252c36"/>
            <path d="M51 40Q52 22 67 25Q75 26 80 21Q93 23 92 43Q95 61 69 68Q43 65 51 40Z" fill="#fffbef"/>
            <path d="M82 38L98 42L83 47Z" fill="#ffad34"/>
            <path d="M22 49L66 58L106 51L101 83L62 90L27 81Z" fill="#acd5ff"/>
            <path d="M22 49L66 58L52 73L9 62ZM66 58L106 51L117 65L79 73Z" fill="#deefff"/>
            <path d="M66 59L62 90" fill="none"/>
            <path d="M31 49Q31 34 47 43L56 54Q36 63 31 49Z" fill="#39404a"/>
        </g>
        <circle cx="71" cy="35" r="3.4" fill="#252c36"/>
        <ellipse cx="68" cy="43" rx="4.5" ry="2.5" fill="#ffccb3"/>
        <path fill="#3679ed" d="M17 18l2 7 7 2-7 2-2 7-2-7-7-2 7-2ZM107 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z"/>
    </svg>
}
