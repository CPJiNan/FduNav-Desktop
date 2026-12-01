import {storage as localStorage} from '../../shared/storage'
import {useEffect, useRef, useState} from 'react'
import {treeholeSections, isCustomSection, normalizeSectionName, type SectionChoice, type TreeholeSection} from '../../../src/shared/treehole-sections'
import {Icon} from '../../../src/renderer/src/Icon'

const builtins = Object.keys(treeholeSections) as TreeholeSection[]
const defaultSections: SectionChoice[] = [...builtins]

function sectionLabel(choice: SectionChoice) {
    if (choice.startsWith('custom:')) return choice.slice('custom:'.length)
    return treeholeSections[choice as TreeholeSection].name
}

function sameSection(a: SectionChoice, b: SectionChoice) {
    return normalizeSectionName(sectionLabel(a)) === normalizeSectionName(sectionLabel(b))
}

function parseSection(value: string): SectionChoice {
    if (builtins.includes(value as TreeholeSection)) return value as TreeholeSection
    return value.startsWith('custom:') ? value as `custom:${string}` : `custom:${value}`
}

function readSections(json: string | null) {
    if (!json) return defaultSections
    try {
        const saved = JSON.parse(json)
        if (!Array.isArray(saved)) return defaultSections
        const values = saved.filter((value): value is string => typeof value === 'string' && Boolean(value.trim()))
        if (!values.length) return defaultSections
        // Before v2 only custom names were stored. Keep those names and restore the six defaults.
        const isCurrentFormat = values.some(value => value.startsWith('custom:') || builtins.includes(value as TreeholeSection))
        const choices: SectionChoice[] = isCurrentFormat
            ? values.map(parseSection)
            : [...defaultSections, ...values.map(value => `custom:${value}` as `custom:${string}`)]
        return [...defaultSections, ...choices].filter((choice, index, all) => all.findIndex(item => sameSection(item, choice)) === index)
    } catch { return defaultSections }
}

export function TreeholeSections({username, section, select}: {
    username: string; section?: SectionChoice; select: (section?: SectionChoice) => void
}) {
    const storageKey = 'fdunav:treehole:sections:v2:' + username
    const legacyStorageKey = 'fdunav:treehole:sections:v1:' + username
    const [sections, setSections] = useState<SectionChoice[]>(() => {
        const current = localStorage.getItem(storageKey)
        return readSections(current ?? localStorage.getItem(legacyStorageKey))
    })
    const [editing, setEditing] = useState(false)
    const [draft, setDraft] = useState('')
    const [saveError, setSaveError] = useState(false)
    const nav = useRef<HTMLElement>(null)
    const plus = useRef<HTMLButtonElement>(null)
    useEffect(() => {
        nav.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'})
    }, [section])
    function finish() {
        setDraft('')
        setEditing(false)
        plus.current?.focus()
    }
    function persist(next: SectionChoice[]) {
        setSections(next)
        try { localStorage.setItem(storageKey, JSON.stringify(next)); setSaveError(false) }
        catch { setSaveError(true) }
    }
    function add() {
        const name = draft.trim()
        const key = normalizeSectionName(name)
        if (!key || key.length > 128) return
        if (key === '全部') {
            select()
            finish()
            return
        }
        const builtin = builtins.find(id => normalizeSectionName(treeholeSections[id].name) === key || normalizeSectionName(id) === key)
        const choice = builtin ?? (`custom:${name}` as const)
        const existing = sections.find(item => sameSection(item, choice))
        if (!existing) persist([...sections, choice])
        select(existing ?? choice)
        finish()
    }
    function remove(choice: SectionChoice) {
        persist(sections.filter(item => !sameSection(item, choice)))
        if (section && sameSection(section, choice)) select()
    }
    return <>
        <div className="hole-section-bar">
            <nav ref={nav} className="hole-sections" aria-label="树洞专区">
                <button aria-pressed={!section} onClick={() => select()}>全部</button>
                {sections.map(choice => <span className={'hole-section-tab' + (section === choice ? ' is-active' : '')} key={choice}>
                    <button className="hole-section-select" title={sectionLabel(choice)} aria-pressed={section === choice}
                        onClick={() => select(choice)}>{sectionLabel(choice)}</button>
                    {isCustomSection(choice) && <button className="hole-section-remove icon-button" title={'删除' + sectionLabel(choice)} aria-label={'删除' + sectionLabel(choice)}
                        onClick={event => { event.stopPropagation(); remove(choice) }}><Icon name="close"/></button>}
                </span>)}
            </nav>
            <button ref={plus} className="icon-button" aria-label="添加专区" title="添加专区" aria-expanded={editing}
                onClick={() => editing ? finish() : setEditing(true)}><Icon name="plus"/></button>
        </div>
        {editing && <form className="hole-section-form" onSubmit={e => { e.preventDefault(); add() }}
            onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) finish() }}>
            <input list="hole-section-options" aria-label="专区名称" placeholder="输入专区名称" autoFocus maxLength={128} value={draft} onChange={e => setDraft(e.target.value)}/>
            <datalist id="hole-section-options">{builtins.filter(id => !sections.includes(id)).map(id => <option key={id} value={treeholeSections[id].name}/>)}</datalist>
            <button className="primary-button" disabled={!draft.trim() || normalizeSectionName(draft).length > 128}>创建</button>
            <button type="button" className="icon-button" title="取消" aria-label="取消创建" onClick={finish}><Icon name="close"/></button>
        </form>}
        {saveError && <p role="alert">专区已创建，本次未能保存到本机。</p>}
    </>
}
