import {type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState} from 'react'
import {
    defaultLlmResponseLimitMiB,
    emptyLlmSettings,
    type LlmProfile,
    type LlmProfiles,
    type LlmSettings,
    maxLlmResponseLimitMiB,
    minLlmResponseLimitMiB,
    summaryPromptMaxLength,
    validateLlmSettings
} from '../../shared/llm'
import {
    dailyExtractPromptMaxLength,
    dailyGenerationPromptMaxLength,
    dailyInstructionsMaxLength,
    defaultToolDescriptions
} from '../../shared/llm-prompts'
import {Icon} from './Icon'
import {MemoryPanel} from './MemoryPanel'
import {UsagePanel} from './UsagePanel'
import {WebSearchPanel} from './WebSearchPanel'
import './styles/llm.css'

const promptFields = [
    {key: 'chatPrompt', read: (value: LlmSettings) => value.chatPrompt, label: '聊天提示词'},
    {key: 'summaryPrompt', read: (value: LlmSettings) => value.summaryPrompt, label: '通知摘要提示词'},
    {key: 'connectionTestPrompt', read: (value: LlmSettings) => value.connectionTestPrompt, label: '测试连接提示词'},
] as const


function ResetPromptButton({label, onReset}: { label: string; onReset: () => void }) {
    return <button type="button" className="icon-button llm-prompt-reset" title="恢复默认"
                   aria-label={`恢复默认${label}`} onClick={onReset}><Icon name="reset"/></button>
}

function PromptSection({id, label, onReset, children}: {
    id: string; label: string; onReset?: () => void; children: ReactNode
}) {
    const [expanded, setExpanded] = useState(false)
    return <section data-local-motion="" className={`llm-prompt-section${expanded ? ' is-expanded' : ''}`}>
        <div className="llm-prompt-heading">
            <h4>
                <button type="button" id={`${id}-label`} className="llm-prompt-toggle"
                        aria-expanded={expanded} aria-controls={`${id}-body`}
                        onClick={() => {
                            setExpanded(value => !value);
                        }}>
                    <Icon name="chevron"/><span>{label}</span>
                </button>
            </h4>
            {onReset && <ResetPromptButton label={label} onReset={onReset}/>}
        </div>
        <div id={`${id}-body`} className="llm-prompt-body" inert={!expanded} aria-hidden={!expanded}>
            <div><div className="llm-prompt-inner">{children}</div></div>
        </div>
    </section>
}

const newProfileName = '新建配置'

function profileChanged(selected: LlmProfile | undefined, profileName: string, settings: LlmSettings,
                        apiKey: string, clearApiKey: boolean): boolean {
    return profileName !== (selected?.name ?? newProfileName) || settings.baseUrl !== (selected?.baseUrl ?? '') ||
        settings.model !== (selected?.model ?? '') || apiKey !== '' || clearApiKey ||
        settings.responseLimitMiB !== (selected?.responseLimitMiB ?? defaultLlmResponseLimitMiB)
}

interface ProfileFieldsProps {
    catalog: LlmProfiles
    selected?: LlmProfile
    profileName: string
    changed: boolean
    onSelect: (profile?: LlmProfile) => void
    onRename: (name: string) => void
    onManage: (action: 'activate' | 'remove') => Promise<void>
}

function ProfileFields({catalog, selected, profileName, changed, onSelect, onRename, onManage}: ProfileFieldsProps) {
    return <>
        <div className="llm-field">
            <label htmlFor="llm-profile">API 配置</label>
            <div className="llm-model-control">
                <select id="llm-profile" value={selected?.id ?? ''} onChange={event => {
                    if (changed && !window.confirm('放弃尚未保存的连接修改？')) return
                    onSelect(catalog.profiles.find(item => item.id === event.target.value))
                }}>
                    {catalog.profiles.map(item => <option key={item.id} value={item.id}>
                        {item.name}
                    </option>)}
                    <option value="">＋ {newProfileName}</option>
                </select>
                {selected && selected.id !== catalog.activeProfileId && <>
                    <button type="button" className="secondary-button" onClick={() => {
                        void onManage('activate')
                    }}>设为当前
                    </button>
                    <button type="button" className="secondary-button" onClick={() => {
                        void onManage('remove')
                    }}>删除
                    </button>
                </>}
            </div>
        </div>
        <div className="llm-field">
            <label htmlFor="llm-profile-name">配置名称</label>
            <input id="llm-profile-name" required maxLength={64} value={profileName}
                   placeholder="配置名称" onChange={event => {
                onRename(event.target.value)
            }}/>
        </div>
    </>
}

interface LlmStatusProps {
    available: boolean
    loaded: boolean
    busy: boolean
    testing: boolean
    fetchingModels: boolean
    testResult: string
    error: string
    onRetry: () => void
}

function LlmStatus({available, loaded, busy, testing, fetchingModels, testResult, error, onRetry}: LlmStatusProps) {
    return <>
        {!available && <p className="account-error" role="alert">LLM 设置服务不可用。</p>}
        {busy && !loaded && <p className="llm-status" role="status">读取中…</p>}
        {testing && <p className="llm-status" role="status">正在测试连接…</p>}
        {fetchingModels && <p className="llm-status" role="status">正在获取模型…</p>}
        {testResult && <p className="llm-status" role="status">{testResult}</p>}
        {error && <div className="llm-error"><p className="account-error" role="alert">{error}</p>
            {!loaded && available && <button type="button" className="secondary-button" disabled={busy}
                                             onClick={onRetry}>重试</button>}
        </div>}
    </>
}

export function LlmPanel({active}: { active: boolean }) {
    const [settings, setSettings] = useState<LlmSettings>(emptyLlmSettings)
    const [apiKey, setApiKey] = useState('')
    const [clearApiKey, setClearApiKey] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [busy, setBusy] = useState(false)
    const [toggling, setToggling] = useState(false)
    const [error, setError] = useState('')
    const [testing, setTesting] = useState(false)
    const [testResult, setTestResult] = useState('')
    const [models, setModels] = useState<string[] | null>(null)
    const [fetchingModels, setFetchingModels] = useState(false)
    const initialModelsRequested = useRef(false)
    const requestVersion = useRef(0)
    const [retry, setRetry] = useState(0)
    const api = window.fdunav?.host.llm
    const [catalog, setCatalog] = useState<LlmProfiles>({profiles: [], activeProfileId: null})
    const [profileId, setProfileId] = useState<string | null>(null)
    const [profileName, setProfileName] = useState(newProfileName)
    const selected = catalog.profiles.find(item => item.id === profileId)
    const current = catalog.profiles.find(item => item.id === catalog.activeProfileId)
    const descriptions = new Map(Object.entries(settings.toolDescriptions))
    const modelOptions = new Set(models)
    if (settings.model) modelOptions.add(settings.model)
    const changed = profileChanged(selected, profileName, settings, apiKey, clearApiKey)

    const edited = useCallback(() => {
        setError('')
        setTestResult('')
    }, [])

    const selectProfile = useCallback((profile?: LlmProfile) => {
        setProfileId(profile?.id ?? null)
        setProfileName(profile?.name ?? newProfileName)
        setSettings(value => ({
            ...value, baseUrl: profile?.baseUrl ?? '', model: profile?.model ?? '',
            responseLimitMiB: profile?.responseLimitMiB ?? defaultLlmResponseLimitMiB,
            hasApiKey: profile?.hasApiKey ?? false
        }))
        setModels(null)
        setApiKey('')
        setClearApiKey(false)
        edited()
    }, [edited])

    const draft = useCallback(() => {
        const target = api ? {profileId, profileName} : {}
        return {...settings, apiKey, clearApiKey, ...target}
    }, [api, profileId, profileName, settings, apiKey, clearApiKey])

    function confirmDestination(name: string, baseUrl: string) {
        const destination = new URL(baseUrl).origin
        return !current || new URL(current.baseUrl).origin === destination ||
            window.confirm(`启用「${name}」后，后续聊天上下文、日报和摘要将发送至 ${destination}。确认切换？`)
    }

    async function manageProfile(action: 'activate' | 'remove') {
        if (!api || !selected || busy || toggling) return
        const activating = action === 'activate'
        if (activating && changed) {
            setError('请先保存配置修改。')
            return
        }
        if (activating && !confirmDestination(selected.name, selected.baseUrl)) return
        if (!activating && !window.confirm(`删除「${selected.name}」及其已保存的密钥？`)) return
        setBusy(true)
        edited()
        try {
            if (activating) {
                const result = await api.activateProfile(selected.id)
                if (!result.ok) {
                    setError(result.error)
                    return
                }
                setCatalog({...catalog, activeProfileId: selected.id})
                setTestResult('已切换到「' + selected.name + '」。')
            } else {
                const result = await api.removeProfile(selected.id)
                if (!result.ok) {
                    setError(result.error)
                    return
                }
                setCatalog({...catalog, profiles: catalog.profiles.filter(item => item.id !== selected.id)})
                selectProfile(current)
            }
        } catch {
            setError('配置操作失败，请重新打开设置。')
        } finally {
            setBusy(false)
        }
    }

    useEffect(() => {
        if (!active || loaded || !api) return
        let cancelled = false
        setBusy(true)
        setError('')
        void Promise.all([api.get(), api.listProfiles()]).then(([result, list]) => {
            if (cancelled) return
            setBusy(false)
            if (list && !list.ok) {
                setError(list.error)
                return
            }
            if (result.ok) {
                setSettings({...emptyLlmSettings(), ...result.data})
                if (list) {
                    setCatalog(list.data)
                    selectProfile(list.data.profiles.find(item => item.id === list.data.activeProfileId))
                }
                setLoaded(true)
            } else setError(result.error)
        }).catch(() => {
            if (!cancelled) {
                setBusy(false);
                setError('无法读取 LLM 设置。')
            }
        })
        return () => {
            cancelled = true
        }
    }, [active, loaded, api, retry, selectProfile])

    async function toggleEnabled() {
        if (!api || !loaded || toggling) return
        setToggling(true)
        setError('')
        try {
            const response = await api.setEnabled(!settings.enabled)
            if (!response.ok) {
                setError(response.error);
                return
            }
            setSettings(value => ({...value, enabled: response.data.enabled}))
            edited()
            if (!response.data.enabled) {
                requestVersion.current++
                initialModelsRequested.current = false
                setBusy(false)
                setTesting(false)
                setFetchingModels(false)
            }
        } catch {
            setError('无法更新 LLM 启用状态，请重试。')
        } finally {
            setToggling(false)
        }
    }

    const loadModels = useCallback(async () => {
        if (!api || busy || toggling || !loaded || !settings.enabled) return
        edited()
        const result = validateLlmSettings(draft(), false)
        if (!result.ok) {
            setError(result.error);
            return
        }
        setBusy(true)
        setFetchingModels(true)
        const version = ++requestVersion.current
        try {
            const response = await api.models(result.data)
            if (version !== requestVersion.current) return
            if (response.ok) {
                setModels(response.data)
            } else setError(response.error)
        } catch {
            if (version === requestVersion.current) setError('获取模型失败，请重试。')
        } finally {
            result.data.apiKey = ''
            if (version === requestVersion.current) {
                setBusy(false);
                setFetchingModels(false)
            }
        }
    }, [api, busy, toggling, loaded, settings.enabled, edited, draft])

    useEffect(() => {
        if (!active || !loaded || !settings.enabled || busy || toggling || initialModelsRequested.current) return
        initialModelsRequested.current = true
        if (settings.baseUrl) void loadModels()
    }, [active, loaded, settings.enabled, settings.baseUrl, busy, toggling, loadModels])

    async function save(event: FormEvent) {
        event.preventDefault()
        if (!api || busy || toggling || !loaded || !settings.enabled) return
        setTestResult('')
        const result = validateLlmSettings(draft())
        if (!result.ok) {
            setError(result.error);
            return
        }
        if (profileId === current?.id && !confirmDestination(profileName, result.data.baseUrl)) {
            result.data.apiKey = ''
            return
        }
        setBusy(true)
        setError('')
        try {
            const response = await api.save(result.data)
            if (response.ok) {
                setApiKey('')
                setClearApiKey(false)
                setSettings(value => ({...response.data, enabled: value.enabled}))
                const list = await api.listProfiles()
                if (!list.ok) {
                    setLoaded(false)
                    setError('配置已保存，无法刷新配置列表。')
                    return
                }
                setCatalog(list.data)
                selectProfile(list.data.profiles.find(item => item.name === profileName.trim()))
                setTestResult('配置已保存。')
            } else setError(response.error)
        } catch {
            setError('无法保存 LLM 设置，请重试。')
        } finally {
            result.data.apiKey = '';
            setBusy(false)
        }
    }

    async function testConnection() {
        if (!api || busy || toggling || !loaded || !settings.enabled) return
        setTestResult('')
        const result = validateLlmSettings(draft())
        if (!result.ok) {
            setError(result.error);
            return
        }
        setBusy(true)
        setTesting(true)
        setError('')
        const version = ++requestVersion.current
        try {
            const response = await api.test(result.data)
            if (version !== requestVersion.current) return
            if (response.ok) setTestResult(`连接成功 · ${response.data.elapsedMs} ms`)
            else setError(response.error)
        } catch {
            if (version === requestVersion.current) setError('连接测试失败，请重试。')
        } finally {
            result.data.apiKey = ''
            if (version === requestVersion.current) {
                setBusy(false);
                setTesting(false)
            }
        }
    }

    function promptField({key, label, read}: typeof promptFields[number]) {
        return <PromptSection key={key} id={`llm-${key}`} label={label}
                              onReset={() => {
                                  setSettings(value => ({
                                      ...value,
                                      [key]: read(emptyLlmSettings())
                                  }));
                                  edited()
                              }}>
            <div className="llm-prompt-control">
                <textarea aria-labelledby={`llm-${key}-label`} value={read(settings)}
                          maxLength={summaryPromptMaxLength} spellCheck={false}
                          onChange={event => {
                              setSettings({...settings, [key]: event.target.value});
                              edited()
                          }}/>
            </div>
        </PromptSection>
    }

    const saving = busy && loaded && !testing && !fetchingModels
    const disabled = !api || !loaded || toggling
    return <div className="llm-settings">
        <form className="llm-panel" onSubmit={event => {
            void save(event)
        }} aria-busy={busy || toggling}>
            <h3 className="llm-section-heading">常规</h3>
            <div className="llm-field llm-enable-field">
                <label id="llm-enable-label" htmlFor="llm-enable">启用</label>
                <button id="llm-enable" type="button" role="switch" className="llm-switch"
                        aria-labelledby="llm-enable-label" aria-checked={settings.enabled}
                        disabled={disabled || saving} onClick={() => {
                    void toggleEnabled()
                }}>
                    <span className="llm-switch-track" aria-hidden="true"><span/></span>
                </button>
            </div>
            <fieldset disabled={disabled || busy || !settings.enabled}>
                {api && <ProfileFields catalog={catalog} selected={selected} profileName={profileName}
                                       changed={changed}
                                       onSelect={selectProfile} onManage={manageProfile} onRename={name => {
                    setProfileName(name)
                    edited()
                }}/>}
                <div className="llm-field">
                    <label htmlFor="llm-base-url">接口地址</label>
                    <input id="llm-base-url" type="url" value={settings.baseUrl} required maxLength={2048}
                           placeholder="https://example.com/v1" autoCapitalize="none" spellCheck={false}
                           onChange={event => {
                               setSettings({...settings, baseUrl: event.target.value, model: ''});
                               setModels(null);
                               edited()
                           }}/>
                </div>
                <div className="llm-field">
                    <label htmlFor="llm-api-key">API Key</label>
                    <div className="llm-key-control">
                        <input id="llm-api-key" type="password" value={apiKey} maxLength={4096}
                               autoComplete="new-password"
                               autoCapitalize="none" spellCheck={false} disabled={clearApiKey}
                               placeholder={settings.hasApiKey ? '已配置密钥' : '可选'}
                               onChange={event => {
                                   setApiKey(event.target.value);
                                   setModels(null);
                                   edited()
                               }}/>
                        {settings.hasApiKey && <label className="llm-clear-key">
                            <input type="checkbox" checked={clearApiKey} onChange={event => {
                                setClearApiKey(event.target.checked);
                                setApiKey('');
                                setModels(null);
                                edited()
                            }}/>清除已保存的密钥
                        </label>}
                    </div>
                </div>
                <div className="llm-field">
                    <label htmlFor="llm-model">模型名称</label>
                    <div className="llm-model-control">
                        <select id="llm-model" value={settings.model} required
                                onChange={event => {
                                    setSettings({...settings, model: event.target.value});
                                    edited()
                                }}>
                            <option value="">请选择模型</option>
                            {Array.from(modelOptions).map(model => <option key={model} value={model}>{model}</option>)}
                        </select>
                        <button type="button" className="secondary-button"
                                onClick={() => {
                                    void loadModels()
                                }}>{fetchingModels ? '获取中…' : '获取模型'}</button>
                    </div>
                </div>
                <div className="llm-field">
                    <label htmlFor="llm-response-limit">响应上限</label>
                    <div className="llm-limit-control">
                        <input id="llm-response-limit" type="number" min={minLlmResponseLimitMiB}
                               max={maxLlmResponseLimitMiB} step={1} required
                               value={settings.responseLimitMiB}
                               onChange={event => {
                                   setSettings({...settings, responseLimitMiB: Number(event.target.value)});
                                   edited()
                               }}/>
                        <span aria-hidden="true">MiB</span>
                    </div>
                </div>
                <section className="llm-prompts" aria-labelledby="llm-prompts-heading">
                    <h3 id="llm-prompts-heading">全局提示词</h3>
                    {promptField(promptFields[0])}
                    <PromptSection id="llm-daily" label="日报提示词">
                        <div className="llm-tool-prompts">
                            <div className="llm-prompt-control llm-tool-prompt">
                                <div className="llm-prompt-toolbar">
                                    <label htmlFor="llm-daily-extract">事项提取提示词</label>
                                    <ResetPromptButton label="事项提取提示词" onReset={() => {
                                        setSettings(value => ({
                                            ...value,
                                            dailyExtractPrompt: emptyLlmSettings().dailyExtractPrompt
                                        }))
                                        edited()
                                    }}/>
                                </div>
                                <textarea id="llm-daily-extract" value={settings.dailyExtractPrompt}
                                          maxLength={dailyExtractPromptMaxLength} spellCheck={false}
                                          onChange={event => {
                                              setSettings({...settings, dailyExtractPrompt: event.target.value});
                                              edited()
                                          }}/>
                            </div>
                            <div className="llm-prompt-control llm-tool-prompt">
                                <div className="llm-prompt-toolbar">
                                    <label htmlFor="llm-daily-generation">日报生成提示词</label>
                                    <ResetPromptButton label="日报生成提示词" onReset={() => {
                                        setSettings(value => ({
                                            ...value,
                                            dailyGenerationPrompt: emptyLlmSettings().dailyGenerationPrompt
                                        }))
                                        edited()
                                    }}/>
                                </div>
                                <textarea id="llm-daily-generation" value={settings.dailyGenerationPrompt}
                                          maxLength={dailyGenerationPromptMaxLength} spellCheck={false}
                                          onChange={event => {
                                              setSettings({...settings, dailyGenerationPrompt: event.target.value});
                                              edited()
                                          }}/>
                            </div>
                            <div className="llm-prompt-control llm-tool-prompt">
                                <div className="llm-prompt-toolbar">
                                    <label htmlFor="llm-daily-instructions">生成要求</label>
                                    <ResetPromptButton label="生成要求" onReset={() => {
                                        setSettings(value => ({
                                            ...value,
                                            dailyInstructions: emptyLlmSettings().dailyInstructions
                                        }))
                                        edited()
                                    }}/>
                                </div>
                                <textarea id="llm-daily-instructions" value={settings.dailyInstructions}
                                          rows={3} maxLength={dailyInstructionsMaxLength} spellCheck={false}
                                          onChange={event => {
                                              setSettings({...settings, dailyInstructions: event.target.value});
                                              edited()
                                          }}/>
                            </div>
                        </div>
                    </PromptSection>
                    {promptFields.slice(1).map(field => promptField(field))}
                    <PromptSection id="llm-tools" label="工具提示词">
                        <div className="llm-tool-prompts">
                            {Object.entries(defaultToolDescriptions).map(([name, fallback]) => <div
                                className="llm-prompt-control llm-tool-prompt" key={name}>
                                <div className="llm-prompt-toolbar">
                                    <label htmlFor={`llm-tool-${name}`}>{name}</label>
                                    <ResetPromptButton label={`${name} 提示词`} onReset={() => {
                                        setSettings(value => ({
                                            ...value, toolDescriptions: {
                                                ...value.toolDescriptions, [name]: fallback,
                                            }
                                        }));
                                        edited()
                                    }}/>
                                </div>
                                <textarea id={`llm-tool-${name}`} value={descriptions.get(name) ?? fallback}
                                          maxLength={2000} spellCheck={false}
                                          onChange={event => {
                                              setSettings({
                                                  ...settings, toolDescriptions: {
                                                      ...settings.toolDescriptions, [name]: event.target.value,
                                                  }
                                              });
                                              edited()
                                          }}/>
                            </div>)}
                        </div>
                    </PromptSection>
                </section>
                <div className="llm-actions">
                    <button type="submit"
                            className="primary-button">{saving ? '保存中…' : '保存'}</button>
                    <button type="button" className="secondary-button"
                            onClick={() => {
                                void testConnection()
                            }}>{testing ? '测试中…' : '测试连接'}</button>
                </div>
            </fieldset>
            <LlmStatus available={!!api} loaded={loaded} busy={busy} testing={testing} fetchingModels={fetchingModels}
                       testResult={testResult} error={error} onRetry={() => {
                setRetry(value => value + 1)
            }}/>
        </form>
        <WebSearchPanel active={active}/>
        <UsagePanel active={active}/><MemoryPanel active={active}/></div>
}
