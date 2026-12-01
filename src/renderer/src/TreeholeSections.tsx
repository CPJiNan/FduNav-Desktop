import {useEffect, useRef, useState} from 'react'
import {treeholeSections, normalizeSectionName, type SectionChoice, type TreeholeSection} from '../../shared/treehole-sections'
import {Icon} from './Icon'

const builtins = Object.keys(treeholeSections) as TreeholeSection[]
export function TreeholeSections({username, section, select}: {
    username: string; section?: SectionChoice; select: (section?: SectionChoice) => void
}) {
    const storageKey = 'fdunav:treehole:sections:v1:' + username
    const [names, setNames] = useState<string[]>(() => {
        try {
            const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
            return Array.isArray(saved) ? saved.filter(n => typeof n === 'string' && n.trim()) : []
        } catch { return [] }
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
    function add() {
        const name = draft.trim()
        const key = normalizeSectionName(name)
        if (!key || key.length > 128) return
        const builtin = builtins.find(id => normalizeSectionName(treeholeSections[id].name) === key)
        const existing = names.find(value => normalizeSectionName(value) === key)
        if (key === '全部' || builtin) select(builtin)
        else {
            if (!existing) {
                const next = [...names, name]
                setNames(next)
                try { localStorage.setItem(storageKey, JSON.stringify(next)); setSaveError(false) }
                catch { setSaveError(true) }
            }
            select(`custom:${existing ?? name}`)
        }
        finish()
    }
    return <>
        <div className="hole-section-bar">
            <nav ref={nav} className="hole-sections" aria-label="树洞专区">
                <button aria-pressed={!section} onClick={() => select()}>全部</button>
                {builtins.map(id => <button key={id} aria-pressed={section === id} onClick={() => select(id)}>{treeholeSections[id].name}</button>)}
                {names.map(name => <button key={name} title={name} aria-pressed={section === 'custom:' + name}
                    onClick={() => select(`custom:${name}`)}>{name}</button>)}
            </nav>
            <button ref={plus} className="icon-button" aria-label="添加专区" title="添加专区" aria-expanded={editing}
                onClick={() => editing ? finish() : setEditing(true)}><Icon name="plus"/></button>
        </div>
        {editing && <form className="hole-section-form" onSubmit={e => { e.preventDefault(); add() }}
            onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) finish() }}>
            <input aria-label="专区名称" placeholder="专区名称" autoFocus maxLength={128} value={draft} onChange={e => setDraft(e.target.value)}/>
            <button className="primary-button" disabled={!draft.trim() || normalizeSectionName(draft).length > 128}>创建</button>
            <button type="button" className="icon-button" title="取消" aria-label="取消创建" onClick={finish}><Icon name="close"/></button>
        </form>}
        {saveError && <p role="alert">专区已创建，本次未能保存到本机。</p>}
    </>
}
