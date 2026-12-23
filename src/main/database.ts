import type {ChatTraceEvent} from '../shared/agent'
import type {Memory} from '../shared/memory'
import {validateMemory} from '../shared/memory'
import type {ChatSession, UsageSummary, UsageTotals} from '../shared/chat'
import {DatabaseSync} from 'node:sqlite'
import {createHash, randomUUID} from 'node:crypto'
import type {Compaction} from './chat-context'
import {type AdditionalLlmPrompts, readAdditionalLlmPrompts} from '../shared/llm-prompts'
import {defaultLlmResponseLimitMiB, isLlmResponseLimitMiB, type LlmProfiles, validLlmProfileId} from '../shared/llm'
import type {Theme} from '../shared/accounts'
import {githubProxies, normalizeGithubProxy} from '../shared/plugins'
import {validWidgetBounds, type WidgetPreferences} from '../shared/plugin-widgets'
import {type CloseAction, isCloseAction, normalizeSidebarItems, type SidebarItem} from '../shared/general-settings'
import {
    isNoticeRefreshInterval,
    isNoticeReminderMode,
    type NoticeRefreshInterval,
    type NoticeReminderMode
} from '../shared/notification-settings'
import type {Notice, NoticeList, NoticeRef, NoticeRelevanceChoice, ParsedNotice} from '../shared/notices'
import type {Timetable} from '../shared/timetable'
import {type CalendarEvent, weekStartDate} from '../shared/calendar'
import {type CalendarReminderMinutes, isCalendarReminderMinutes} from '../shared/calendar-reminders'
import type {Todo} from '../shared/todos'
import {defaultSources, type MessageSource, type SourceId} from '../shared/sources.ts'
import {isResearchSource, readResearchSources, type ResearchSource, type ResearchSourceMode} from '../shared/research'
import {
    emptyMessagePreferences,
    type MessagePreferences,
    validateMessagePreferences
} from '../shared/message-preferences.ts'

const defaultSourceRank = new Map<string, number>(defaultSources.map((source, index) => [source.id, index]))

export interface SavedAccount {
    username: string
    cookies: Uint8Array
    target: string
    last_login: string
}

export interface SavedLlmSettings extends AdditionalLlmPrompts {
    baseUrl: string;
    model: string;
    encryptedApiKey: Uint8Array | null
    summaryPrompt: string
    responseLimitMiB: number
}

export interface SavedResearchSettings {
    searchDepth: 'basic' | 'advanced'
    searchMaxResults: number
    searchMaxSnippetChars: number
    searchTimeoutSeconds: number
    httpTimeoutSeconds: number
    campusMaxContentChars: number
    researchMaxToolCalls: number
    maxCampusPages: number
    requestBudgetSeconds: number
    reviewEnabled: boolean
    encryptedSearchApiKey: Uint8Array | null
}

export class AppDatabase {
    onAgendaChanged?: (username: string) => void
    private db: DatabaseSync
    private helperProfile?: {pluginId: string; id: string}
    private transactionDepth = 0
    private commitCallbacks: (() => void)[] = []

    constructor(path: string) {
        this.db = new DatabaseSync(path)
        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA secure_delete = ON;
            CREATE TABLE IF NOT EXISTS daily_records (
                username TEXT NOT NULL, category TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY(username, category, id)
            );
            CREATE TABLE IF NOT EXISTS memories (
                username TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY (username, id)
            );
            CREATE TABLE IF NOT EXISTS llm_usage (
                id INTEGER PRIMARY KEY, username TEXT NOT NULL, turn_id TEXT NOT NULL,
                model TEXT NOT NULL, prompt_tokens INTEGER, completion_tokens INTEGER,
                elapsed_ms INTEGER NOT NULL, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS llm_usage_owner_time ON llm_usage (username, created_at);
            CREATE TABLE IF NOT EXISTS chat_traces (
                username TEXT NOT NULL, turn_id TEXT NOT NULL, event_id TEXT NOT NULL,
                position INTEGER NOT NULL, data TEXT NOT NULL, details TEXT,
                PRIMARY KEY (username, turn_id, event_id)
            );
            CREATE INDEX IF NOT EXISTS chat_traces_event_kind ON chat_traces (username, json_extract(data, '$.kind'));
            CREATE TABLE IF NOT EXISTS chat_payloads (
                username TEXT NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (username, hash)
            );
            CREATE TABLE IF NOT EXISTS chat_context_updates (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, data TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS chat_context_updates_owner ON chat_context_updates (username, seq);
            CREATE TABLE IF NOT EXISTS chat_running_turns (
                username TEXT PRIMARY KEY, turn_id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS chat_compactions (username TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS chat_conversations (username TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS chat_sessions (
                id TEXT PRIMARY KEY, username TEXT NOT NULL, storage_key TEXT NOT NULL UNIQUE,
                title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                source_mode TEXT NOT NULL DEFAULT 'auto', renamed INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS chat_sessions_owner ON chat_sessions (username, updated_at DESC);
            CREATE TABLE IF NOT EXISTS chat_selection (username TEXT PRIMARY KEY, session_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS timetable_cache (
                username TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY (username, kind)
            );
            CREATE TABLE IF NOT EXISTS calendar_events (
                username TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY (username, id)
            );
            CREATE TABLE IF NOT EXISTS calendar_reminder_deliveries (
                username TEXT NOT NULL, event_id TEXT NOT NULL, remind_at INTEGER NOT NULL,
                PRIMARY KEY (username, event_id),
                FOREIGN KEY (username, event_id) REFERENCES calendar_events (username, id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS todos (
                username TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY (username, id)
            );
            CREATE TABLE IF NOT EXISTS elearning_imports (
                username TEXT NOT NULL, course_id TEXT NOT NULL, assignment_id TEXT NOT NULL,
                imported_at TEXT NOT NULL,
                PRIMARY KEY (username, course_id, assignment_id)
            );
            CREATE TABLE IF NOT EXISTS todo_reminder_deliveries (
                username TEXT NOT NULL, todo_id TEXT NOT NULL, remind_at INTEGER NOT NULL,
                PRIMARY KEY (username, todo_id),
                FOREIGN KEY (username, todo_id) REFERENCES todos (username, id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS account (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                username TEXT NOT NULL, cookies BLOB NOT NULL,
                target TEXT NOT NULL, last_login TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mail_connections (
                username TEXT PRIMARY KEY, encrypted_configuration BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS mail_drafts (
                username TEXT NOT NULL, id TEXT NOT NULL, encrypted_data BLOB NOT NULL, updated_at TEXT NOT NULL,
                PRIMARY KEY (username, id)
            );
            CREATE TABLE IF NOT EXISTS mail_sends (
                username TEXT NOT NULL, id TEXT NOT NULL, encrypted_data BLOB NOT NULL,
                PRIMARY KEY (username, id)
            );
            CREATE TABLE IF NOT EXISTS message_sources (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                url TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                revision INTEGER NOT NULL DEFAULT 1,
                list_url TEXT,
                updated_at TEXT,
                last_error TEXT
            );
            CREATE TABLE IF NOT EXISTS notices (
                source_id TEXT NOT NULL REFERENCES message_sources (id) ON DELETE CASCADE,
                url TEXT NOT NULL,
                title TEXT NOT NULL,
                published TEXT NOT NULL,
                PRIMARY KEY (source_id, url)
            );
            CREATE INDEX IF NOT EXISTS notices_published ON notices (published DESC);
            CREATE TABLE IF NOT EXISTS notice_reads (
                username TEXT NOT NULL, source_id TEXT NOT NULL, url TEXT NOT NULL,
                PRIMARY KEY (username, source_id, url),
                FOREIGN KEY (source_id, url) REFERENCES notices (source_id, url) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS notice_relevance_choices (
                username TEXT NOT NULL, source_id TEXT NOT NULL, url TEXT NOT NULL,
                relevance TEXT NOT NULL CHECK (relevance IN ('related', 'maybe', 'none')),
                PRIMARY KEY (username, source_id, url),
                FOREIGN KEY (source_id, url) REFERENCES notices (source_id, url) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS llm_profiles (
                id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
                base_url TEXT NOT NULL, model TEXT NOT NULL, api_key BLOB,
                response_limit_mib INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS notice_summary_cache (
                source_id TEXT NOT NULL,
                url TEXT NOT NULL,
                cache_key TEXT NOT NULL,
                model TEXT NOT NULL,
                summary TEXT NOT NULL,
                relevance TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                PRIMARY KEY (source_id, url, cache_key),
                FOREIGN KEY (source_id, url) REFERENCES notices (source_id, url) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS notice_body_fingerprints (
                source_id TEXT NOT NULL, url TEXT NOT NULL, digest TEXT NOT NULL, checked_at INTEGER NOT NULL,
                PRIMARY KEY (source_id, url),
                FOREIGN KEY (source_id, url) REFERENCES notices (source_id, url) ON DELETE CASCADE
            );
            CREATE TRIGGER IF NOT EXISTS notice_metadata_changed AFTER UPDATE OF title, published ON notices
                WHEN OLD.title <> NEW.title OR OLD.published <> NEW.published
                BEGIN DELETE FROM notice_summary_cache WHERE source_id = NEW.source_id AND url = NEW.url; END;
            CREATE TABLE IF NOT EXISTS research_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                search_depth TEXT NOT NULL,
                search_max_results INTEGER NOT NULL,
                search_max_snippet_chars INTEGER NOT NULL,
                search_timeout_seconds REAL NOT NULL,
                http_timeout_seconds REAL NOT NULL,
                campus_max_content_chars INTEGER NOT NULL,
                research_max_tool_calls INTEGER NOT NULL,
                max_campus_pages INTEGER NOT NULL,
                request_budget_seconds REAL NOT NULL,
                review_enabled INTEGER NOT NULL,
                search_api_key BLOB
            );
            CREATE TABLE IF NOT EXISTS research_sources (
                username TEXT NOT NULL, source_id TEXT NOT NULL,
                data TEXT NOT NULL, updated_at TEXT NOT NULL,
                PRIMARY KEY (username, source_id)
            );
            CREATE TABLE IF NOT EXISTS campus_tokens (
                username TEXT PRIMARY KEY, encrypted_tokens BLOB NOT NULL, updated_at TEXT NOT NULL
            );
        `)
        this.db.exec('PRAGMA foreign_keys = ON;')
        this.migrateLlmSettings()
        this.initializeSources()
    }

    private migrateLlmSettings() {
        if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='llm_settings'").get()) return
        this.transaction(() => {
            const limit = Number(this.db.prepare("SELECT value FROM preferences WHERE key='llm_response_limit_mib'").get()?.value)
            const responseLimit = isLlmResponseLimitMiB(limit) ? limit : defaultLlmResponseLimitMiB
            const {profiles, activeProfileId} = this.listLlmProfiles()
            const names = new Set(profiles.map(profile => profile.name))
            let name = '默认配置'
            for (let index = 2; names.has(name); index++) name = '默认配置 ' + String(index)
            const id = randomUUID()
            const inserted = this.db.prepare(`INSERT INTO llm_profiles (id, name, base_url, model, api_key, response_limit_mib)
                SELECT ?, ?, legacy.base_url, legacy.model, legacy.api_key, ? FROM llm_settings AS legacy
                WHERE legacy.id = 1 AND NOT EXISTS (
                    SELECT 1 FROM llm_profiles WHERE base_url = legacy.base_url AND model = legacy.model
                    AND api_key IS legacy.api_key AND response_limit_mib = ?
                )`).run(id, name, responseLimit, responseLimit)
            if (inserted.changes && activeProfileId === null) this.activateLlmProfile(id)
            this.db.exec("INSERT OR IGNORE INTO preferences SELECT 'llm_summary_prompt', summary_prompt FROM llm_settings WHERE id = 1")
            this.db.exec("DELETE FROM preferences WHERE key='llm_response_limit_mib'; DROP TABLE llm_settings")
        })
    }

    getChatSessions(username: string): Array<Omit<ChatSession, 'busy'> & { storageKey: string }> {
        return this.db.prepare(`SELECT id,
                                       title,
                                       created_at  AS createdAt,
                                       updated_at  AS updatedAt,
                                       source_mode AS sourceMode,
                                       storage_key AS storageKey
                                FROM chat_sessions
                                WHERE username = ?
                                ORDER BY updated_at DESC, rowid DESC`).all(username) as
            Array<Omit<ChatSession, 'busy'> & { storageKey: string }>
    }


    getSelectedChatSession(username: string) {
        let sessions = this.getChatSessions(username)
        if (!sessions.length) {
            this.transaction(() => {
                const turns = JSON.parse(this.getChatConversation(username) ?? '[]') as Array<{ user: string }>
                const session = this.createChatSession(username, username)
                if (turns[0]?.user) this.renameChatSession(username, session.id, turns[0].user.trim().slice(0, 80))
            })
            sessions = this.getChatSessions(username)
        }
        const selected = this.db.prepare('SELECT session_id FROM chat_selection WHERE username = ?').get(username)
        return sessions.find(item => item.id === selected?.session_id) ?? sessions[0]
    }

    getChatSession(username: string, id: string) {
        const session = this.getChatSessions(username).find(item => item.id === id)
        if (!session) throw new Error('对话不存在或已被删除。')
        return session
    }

    createChatSession(username: string, legacyStorageKey?: string) {
        const id = randomUUID(), now = new Date().toISOString()
        return this.transaction(() => {
            const emptySessions = this.getChatSessions(username).filter(item =>
                this.getChatConversation(item.storageKey) === null && !this.getRunningTurn(item.storageKey))
            const selected = this.db.prepare('SELECT session_id FROM chat_selection WHERE username = ?').get(username)
            const empty = emptySessions.find(item => item.id === selected?.session_id) ?? emptySessions.at(0)
            if (empty) {
                this.selectChatSession(username, empty.id)
                for (const duplicate of emptySessions) {
                    if (duplicate.id !== empty.id) this.deleteChatSession(username, duplicate.id)
                }
                return empty
            }
            this.db.prepare(`INSERT INTO chat_sessions (id, username, storage_key, title, created_at, updated_at)
                             VALUES (?, ?, ?, '新对话', ?,
                                     ?)`).run(id, username, legacyStorageKey ?? `chat-session:${id}`, now, now)
            this.selectChatSession(username, id)
            return this.getChatSession(username, id)
        })
    }

    selectChatSession(username: string, id: string) {
        this.getChatSession(username, id)
        this.db.prepare(`INSERT INTO chat_selection
                         VALUES (?, ?) ON CONFLICT(username) DO
        UPDATE SET session_id = excluded.session_id`).run(username, id)
    }

    renameChatSession(username: string, id: string, title: string) {
        this.getChatSession(username, id)
        this.db.prepare('UPDATE chat_sessions SET title = ?, renamed = 1 WHERE username = ? AND id = ?')
            .run(title, username, id)
    }

    touchChatSession(username: string, id: string, text: string, sourceMode: ResearchSourceMode) {
        const session = this.getChatSession(username, id)
        const conversation = this.getChatConversation(session.storageKey)
        const first = !conversation || conversation === '[]'
        this.db.prepare(`UPDATE chat_sessions
                         SET updated_at  = ?,
                             source_mode = ?,
                             title       = CASE WHEN renamed = 0 AND ? THEN ? ELSE title END
                         WHERE username = ?
                           AND id = ?`)
            .run(new Date().toISOString(), sourceMode, Number(first), text.replace(/\s+/g, ' ').slice(0, 80), username, id)
    }

    deleteChatSession(username: string, id: string) {
        const session = this.getChatSession(username, id)
        this.transaction(() => {
            for (const table of ['chat_conversations', 'chat_compactions', 'chat_traces',
                'chat_payloads', 'chat_running_turns', 'chat_context_updates', 'research_sources']) {
                this.db.prepare(`DELETE
                                 FROM ${table}
                                 WHERE username = ?`).run(session.storageKey)
            }
            this.archiveChatUsage(username, session.storageKey)
            this.db.prepare('DELETE FROM chat_sessions WHERE username = ? AND id = ?').run(username, id)
            if (!this.getChatSessions(username).length) this.createChatSession(username)
            this.selectChatSession(username, this.getSelectedChatSession(username).id)
        })
    }

    saveChatTraceEvent(username: string, turnId: string, event: ChatTraceEvent, position: number) {
        const {details, ...data} = event
        const serialized = JSON.stringify(data)
        const detailJson = details === undefined ? null : JSON.stringify(details)
        this.db.prepare(`INSERT INTO chat_traces (username, turn_id, event_id, position, data, details)
                         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(username, turn_id, event_id) DO
        UPDATE
            SET
            position = excluded.position, data = excluded.data, details = COALESCE (excluded.details, chat_traces.details)`)
            .run(username, turnId, event.id, position, serialized, detailJson)
    }

    saveChatTrace(username: string, turnId: string, events: ChatTraceEvent[]) {
        events.forEach((event, index) => {
            this.saveChatTraceEvent(username, turnId, event, index);
        })
    }

    getChatTrace(username: string, turnId: string): ChatTraceEvent[] {
        return this.db.prepare('SELECT data, details FROM chat_traces WHERE username = ? AND turn_id = ? ORDER BY position')
            .all(username, turnId).map(row => ({
                ...JSON.parse(String(row.data)),
                ...(row.details === null ? {} : {details: JSON.parse(String(row.details))})
            })).map(event => this.hydrateChatTrace(username, event))
    }

    saveChatPayload(username: string, value: unknown): string {
        const data = JSON.stringify(value)
        const hash = createHash('sha256').update(data).digest('hex')
        this.db.prepare('INSERT OR IGNORE INTO chat_payloads (username, hash, data) VALUES (?, ?, ?)').run(username, hash, data)
        return hash
    }

    getChatPayload(username: string, hash: string): unknown {
        const row = this.db.prepare('SELECT data FROM chat_payloads WHERE username = ? AND hash = ?').get(username, hash)
        if (!row) throw new Error('模型请求快照缺失。')
        return JSON.parse(String(row.data))
    }

    saveChatModelRequest(username: string, body: Record<string, unknown>): string {
        const {messages, tools, ...options} = body
        return this.saveChatPayload(username, {
            ...options,
            messageRefs: (messages as unknown[]).map(message => this.saveChatPayload(username, message)),
            ...(tools === undefined ? {} : {toolsRef: this.saveChatPayload(username, tools)})
        })
    }

    hydrateChatTrace(username: string, event: ChatTraceEvent): ChatTraceEvent {
        if (!event.details || typeof event.details !== 'object' || !['model', 'compaction'].includes(event.kind)) return event
        const {requestRefs, rawResponseRefs, responseRef, ...details} = event.details as Record<string, unknown>
        return {
            ...event, details: {
                ...details,
                ...(Array.isArray(requestRefs) ? {
                    requests: requestRefs.map(ref => {
                        const {
                            messageRefs,
                            toolsRef,
                            ...options
                        } = this.getChatPayload(username, String(ref)) as Record<string, unknown>
                        return {
                            ...options,
                            messages: (messageRefs as string[]).map(id => this.getChatPayload(username, id)),
                            ...(typeof toolsRef === 'string' ? {tools: this.getChatPayload(username, toolsRef)} : {})
                        }
                    })
                } : {}),
                ...(Array.isArray(rawResponseRefs) ? {rawResponses: rawResponseRefs.map(ref => this.getChatPayload(username, String(ref)))} : {}),
                ...(typeof responseRef === 'string' ? {response: this.getChatPayload(username, responseRef)} : {}),
            }
        }
    }

    appendChatContextUpdate(username: string, value: unknown) {
        this.db.prepare('INSERT INTO chat_context_updates (username, data) VALUES (?, ?)').run(username, JSON.stringify(value))
    }

    getChatContextUpdates(username: string, after = 0): Array<{ seq: number; data: unknown }> {
        return this.db.prepare('SELECT seq, data FROM chat_context_updates WHERE username = ? AND seq > ? ORDER BY seq')
            .all(username, after).map(row => ({seq: Number(row.seq), data: JSON.parse(String(row.data))}))
    }

    clearChatContextUpdates(username: string) {
        this.db.prepare('DELETE FROM chat_context_updates WHERE username = ?').run(username)
    }

    getChatTraceMetadata(username: string, turnId: string): Array<Omit<ChatTraceEvent, 'details'> & {
        hasDetails: boolean
    }> {
        return this.db.prepare('SELECT data, details IS NOT NULL AS has_details FROM chat_traces WHERE username = ? AND turn_id = ? ORDER BY position')
            .all(username, turnId).map(row => ({
                ...JSON.parse(String(row.data)),
                hasDetails: Number(row.has_details) === 1
            }))
    }

    clearChatTrace(username: string) {
        this.db.prepare('DELETE FROM chat_traces WHERE username = ?').run(username)
        this.db.prepare('DELETE FROM chat_payloads WHERE username = ?').run(username)
    }

    removeChatTrace(username: string, turnId: string) {
        this.db.prepare("DELETE FROM chat_traces WHERE username = ? AND turn_id = ? AND json_extract(data, '$.kind') <> 'usage'").run(username, turnId)
    }

    pruneChatTrace(username: string, keepTurns?: number) {
        if (keepTurns === undefined) return
        this.db.prepare(`DELETE
                         FROM chat_traces
                         WHERE username = ?
                           AND json_extract(data, '$.kind') <> 'usage'
                           AND turn_id NOT IN (SELECT turn_id
                                               FROM (SELECT turn_id, MAX(rowid) AS last
                                                     FROM chat_traces
                                                     WHERE username = ?
                                                     GROUP BY turn_id
                                                     ORDER BY last DESC LIMIT ?))`).run(username, username, keepTurns)
    }

    saveRunningTurn(username: string, turnId: string, position: number, data: string) {
        this.db.prepare(`INSERT INTO chat_running_turns (username, turn_id, position, data)
                         VALUES (?, ?, ?, ?) ON CONFLICT(username) DO
        UPDATE SET turn_id = excluded.turn_id, position = excluded.position, data = excluded.data`)
            .run(username, turnId, position, data)
    }

    getRunningTurn(username: string): { turnId: string; position: number; data: string } | null {
        const row = this.db.prepare('SELECT turn_id, position, data FROM chat_running_turns WHERE username = ?').get(username)
        return row ? {turnId: String(row.turn_id), position: Number(row.position), data: String(row.data)} : null
    }

    clearRunningTurn(username: string) {
        this.db.prepare('DELETE FROM chat_running_turns WHERE username = ?').run(username)
    }

    afterCommit(action: () => void) {
        if (this.transactionDepth) this.commitCallbacks.push(action)
        else action()
    }

    dailyRead<T>(username: string, category: string, id: string): T | null {
        const row = this.db.prepare('SELECT data FROM daily_records WHERE username=? AND category=? AND id=?').get(username, category, id)
        return row ? JSON.parse(String(row.data)) as T : null
    }

    dailyEntries<T>(username: string, category: string): [string, T][] {
        return this.db.prepare('SELECT id,data FROM daily_records WHERE username=? AND category=?')
            .all(username, category).map(row => [String(row.id), JSON.parse(String(row.data)) as T])
    }

    dailyKeys(username: string, category: string): string[] {
        return this.db.prepare('SELECT id FROM daily_records WHERE username=? AND category=? ORDER BY id DESC')
            .all(username, category).map(row => String(row.id))
    }

    dailyWrite(username: string, category: string, id: string, value: unknown) {
        this.db.prepare('INSERT OR REPLACE INTO daily_records VALUES (?,?,?,?)').run(username, category, id, JSON.stringify(value))
    }

    dailyDelete(username: string, category: string, id: string) {
        this.db.prepare('DELETE FROM daily_records WHERE username=? AND category=? AND id=?').run(username, category, id)
    }

    transaction<T>(action: () => T): T {
        const start = this.commitCallbacks.length
        this.db.exec('SAVEPOINT agent_write')
        this.transactionDepth++
        let result: T
        try {
            result = action()
            this.db.exec('RELEASE agent_write')
        } catch (error) {
            this.db.exec('ROLLBACK TO agent_write');
            this.db.exec('RELEASE agent_write')
            this.commitCallbacks.splice(start);
            this.transactionDepth--
            throw error
        }
        this.transactionDepth--
        if (!this.transactionDepth) for (const callback of this.commitCallbacks.splice(0)) {
            try {
                callback()
            } catch {
                console.warn('数据已保存，提醒刷新失败，将在下次定时检查时重试。')
            }
        }
        return result
    }

    getMemories(username: string): Memory[] {
        return this.db.prepare('SELECT data FROM memories WHERE username = ? ORDER BY id').all(username)
            .map(row => JSON.parse(String(row.data)) as Memory)
    }

    getMemoryEnabled(username: string): boolean {
        return this.db.prepare('SELECT value FROM preferences WHERE key = ?').get(`memory_enabled:${username}`)?.value === 'true'
    }

    setMemoryEnabled(username: string, enabled: boolean) {
        this.db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .run(`memory_enabled:${username}`, JSON.stringify(enabled))
    }

    saveMemory(username: string, memory: Memory) {
        const checked = validateMemory(memory)
        if (!checked.ok) throw new Error(checked.error)
        this.db.prepare('INSERT INTO memories (username, id, data) VALUES (?, ?, ?) ON CONFLICT(username, id) DO UPDATE SET data = excluded.data')
            .run(username, memory.id, JSON.stringify(memory))
    }

    removeMemory(username: string, id: string) {
        this.db.prepare('DELETE FROM memories WHERE username = ? AND id = ?').run(username, id)
    }

    getCompaction(username: string): Compaction | null {
        const row = this.db.prepare('SELECT data FROM chat_compactions WHERE username = ?').get(username)
        return row ? JSON.parse(String(row.data)) : null
    }

    saveCompaction(username: string, value: Compaction | null) {
        if (!value) this.db.prepare('DELETE FROM chat_compactions WHERE username = ?').run(username)
        else this.db.prepare('INSERT INTO chat_compactions (username, data) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET data = excluded.data')
            .run(username, JSON.stringify(value))
    }

    archiveChatUsage(username: string, storageKey: string) {
        this.db.prepare("UPDATE llm_usage SET username = ?, turn_id = '' WHERE username = ? AND turn_id <> ''")
            .run(username, storageKey)
    }

    recordLlmUsage(username: string, turnId: string | null, model: string,
                   usage: { promptTokens: number | null; completionTokens: number | null }, elapsedMs: number) {
        this.db.prepare('INSERT INTO llm_usage (username, turn_id, model, prompt_tokens, completion_tokens, elapsed_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(username, turnId ?? '', model, usage.promptTokens, usage.completionTokens, Math.round(elapsedMs), new Date().toISOString())
    }

    getChatStats(username: string) {
        const usage = this.db.prepare(`SELECT COUNT(*)                            AS requests,
                                              COALESCE(SUM(prompt_tokens), 0)     AS prompt,
                                              COALESCE(SUM(completion_tokens), 0) AS completion,
                                              COALESCE(SUM(elapsed_ms), 0)        AS elapsed
                                       FROM llm_usage
                                       WHERE username = ? AND turn_id <> ''`).get(username)
        const last = this.db.prepare(`SELECT prompt_tokens FROM llm_usage
                                      WHERE username = ? AND turn_id <> '' ORDER BY id DESC LIMIT 1`).get(username)
        const steps = this.db.prepare("SELECT COUNT(*) AS steps FROM chat_traces WHERE username = ? AND json_extract(data, '$.kind') = 'tool'").get(username)
        const cache = this.db.prepare(`SELECT SUM(json_extract(details, '$.cacheHitTokens')) AS hits
                                       FROM chat_traces
                                       WHERE username = ?
                                         AND json_extract(data, '$.kind') = 'usage'`).get(username)
        if (!usage || !steps || !cache) throw new Error('无法读取聊天统计。')
        const saved = this.db.prepare('SELECT data FROM chat_conversations WHERE username = ?').get(username)
        const turns = saved ? (JSON.parse(String(saved.data)) as unknown[]).length : 0
        return {
            turns, steps: Number(steps.steps), requests: Number(usage.requests),
            promptTokens: Number(usage.prompt), completionTokens: Number(usage.completion),
            cacheHitTokens: Number(cache.hits ?? 0), elapsedMs: Number(usage.elapsed),
            lastPromptTokens: last ? Number(last.prompt_tokens ?? 0) : 0
        }
    }

    getUsage(username: string, now = new Date()): UsageSummary {
        const date = now.toLocaleDateString('sv-SE', {timeZone: 'Asia/Shanghai'})
        const rows = this.db.prepare(`SELECT prompt_tokens, completion_tokens, elapsed_ms, created_at
                                      FROM llm_usage
                                      WHERE (username = ? OR
                                             username IN (SELECT storage_key FROM chat_sessions WHERE username = ?))
                                        AND created_at >= ?`)
            .all(username, username, new Date(`${date.slice(0, 7)}-01T00:00:00+08:00`).toISOString())
        const sum = (today: boolean): UsageTotals => rows.reduce<UsageTotals>((total, row) => {
            if (today && new Date(String(row.created_at)).toLocaleDateString('sv-SE', {timeZone: 'Asia/Shanghai'}) !== date) return total
            total.requests++;
            total.elapsedMs += Number(row.elapsed_ms)
            total.promptTokens += Number(row.prompt_tokens ?? 0);
            total.completionTokens += Number(row.completion_tokens ?? 0)
            if (row.prompt_tokens === null || row.completion_tokens === null) total.missingUsage++
            return total
        }, {promptTokens: 0, completionTokens: 0, elapsedMs: 0, requests: 0, missingUsage: 0})
        return {today: sum(true), month: sum(false)}
    }

    getTodos(username: string): Todo[] {
        return this.db.prepare('SELECT data FROM todos WHERE username = ?').all(username)
            .map(row => JSON.parse(row.data as string) as Todo)
    }

    getTodo(username: string, id: string): Todo | null {
        const row = this.db.prepare('SELECT data FROM todos WHERE username = ? AND id = ?').get(username, id)
        return row ? JSON.parse(row.data as string) as Todo : null
    }

    saveTodo(username: string, todo: Todo) {
        this.db.prepare(`INSERT INTO todos (username, id, data)
                         VALUES (?, ?, ?) ON CONFLICT(username, id) DO
        UPDATE SET data = excluded.data`).run(username, todo.id, JSON.stringify(todo))
        this.agendaChanged(username)
    }

    removeTodo(username: string, id: string) {
        this.db.prepare('DELETE FROM todos WHERE username = ? AND id = ?').run(username, id)
        this.agendaChanged(username)
    }

    hasElearningImport(username: string, courseId: string, assignmentId: string): boolean {
        return !!this.db.prepare('SELECT 1 FROM elearning_imports WHERE username = ? AND course_id = ? AND assignment_id = ?')
            .get(username, courseId, assignmentId)
    }

    markElearningImport(username: string, courseId: string, assignmentId: string, importedAt: string) {
        this.db.prepare(`INSERT INTO elearning_imports (username, course_id, assignment_id, imported_at)
                         VALUES (?, ?, ?, ?) ON CONFLICT(username, course_id, assignment_id) DO NOTHING`)
            .run(username, courseId, assignmentId, importedAt)
    }

    todoReminderDelivered(username: string, id: string, remindAt: number): boolean {
        return !!this.db.prepare('SELECT 1 FROM todo_reminder_deliveries WHERE username = ? AND todo_id = ? AND remind_at = ?')
            .get(username, id, remindAt)
    }

    markTodoReminderDelivered(username: string, id: string, remindAt: number) {
        this.db.prepare(`INSERT INTO todo_reminder_deliveries (username, todo_id, remind_at)
                         VALUES (?, ?, ?) ON CONFLICT(username, todo_id) DO
        UPDATE SET remind_at = excluded.remind_at`).run(username, id, remindAt)
    }

    clearTodoReminderDelivery(username: string, id: string, remindAt: number) {
        this.db.prepare('DELETE FROM todo_reminder_deliveries WHERE username = ? AND todo_id = ? AND remind_at = ?')
            .run(username, id, remindAt)
    }

    activeLlmProfileId(): string | null {
        return this.helperProfile?.id ?? this.savedLlmProfileId()
    }

    private savedLlmProfileId(): string | null {
        const id = this.db.prepare("SELECT value FROM preferences WHERE key='llm_active_profile_id'").get()?.value
        if (id === undefined) return null
        if (!validLlmProfileId(id)) throw new Error('当前配置标识无效。')
        return id
    }

    listLlmProfiles(): LlmProfiles {
        const rows = this.db.prepare(`SELECT id, name, base_url, model, response_limit_mib,
            length(api_key) > 0 AS has_key FROM llm_profiles ORDER BY rowid`).all()
        const profiles = rows.map(row => {
            const {id, name, base_url: baseUrl, model, response_limit_mib: responseLimitMiB} = row
            if (!validLlmProfileId(id) || typeof name !== 'string' || typeof baseUrl !== 'string' ||
                typeof model !== 'string' || !isLlmResponseLimitMiB(responseLimitMiB)) throw new Error('配置数据无效。')
            return {id, name, baseUrl, model, responseLimitMiB, hasApiKey: row.has_key === 1}
        })
        return {profiles, activeProfileId: this.activeLlmProfileId()}
    }

    activateLlmProfile(id: string) {
        if (!this.db.prepare('SELECT 1 FROM llm_profiles WHERE id = ?').get(id)) throw new Error('配置不存在。')
        this.db.prepare("INSERT OR REPLACE INTO preferences (key, value) VALUES ('llm_active_profile_id', ?)").run(id)
        this.helperProfile = undefined
    }

    removeLlmProfile(id: string) {
        if (id === this.activeLlmProfileId() || id === this.savedLlmProfileId()) throw new Error('请先启用另一套配置。')
        if (!this.db.prepare('DELETE FROM llm_profiles WHERE id = ?').run(id).changes) throw new Error('配置不存在。')
    }

    getLlmSettings(id = this.activeLlmProfileId()): SavedLlmSettings | null {
        if (id === null) return null
        const row = this.db.prepare('SELECT base_url, model, api_key, response_limit_mib FROM llm_profiles WHERE id = ?').get(id)
        if (!row) throw new Error('配置不存在，请重新选择。')
        const {base_url: baseUrl, model, api_key: encryptedApiKey, response_limit_mib: responseLimitMiB} = row
        const summaryPrompt = this.db.prepare("SELECT value FROM preferences WHERE key='llm_summary_prompt'").get()?.value
        if (typeof baseUrl !== 'string' || typeof model !== 'string' || typeof summaryPrompt !== 'string' ||
            !isLlmResponseLimitMiB(responseLimitMiB) || (encryptedApiKey !== null && !(encryptedApiKey instanceof Uint8Array))) {
            throw new Error('配置数据无效。')
        }
        let prompts: unknown
        try {
            prompts = JSON.parse(String(this.db.prepare("SELECT value FROM preferences WHERE key = 'llm_prompts'").get()?.value ?? 'null'))
        } catch {
            throw new Error('提示词数据无效。')
        }
        return {baseUrl, model, encryptedApiKey, responseLimitMiB, summaryPrompt, ...readAdditionalLlmPrompts(prompts)}
    }

    getLlmEnabled(): boolean {
        if (this.helperProfile) return true
        return this.db.prepare("SELECT value FROM preferences WHERE key = 'llm_enabled'").get()?.value === 'true'
    }

    setLlmEnabled(enabled: boolean) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('llm_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(JSON.stringify(enabled))
        if (!enabled) this.helperProfile = undefined
    }

    helperLlmOwner() {
        return this.helperProfile?.pluginId
    }

    releaseHelperLlm(pluginId: string) {
        if (this.helperProfile?.pluginId === pluginId) this.helperProfile = undefined
    }

    useHelperLlm(pluginId: string, label: string, value: SavedLlmSettings) {
        const key = 'llm_helper:' + pluginId
        const stored = this.db.prepare('SELECT value FROM preferences WHERE key=?').get(key)?.value
        const {profiles} = this.listLlmProfiles()
        const saved = this.savedLlmProfileId()
        const existing = profiles.find(item => item.id === stored && item.id !== saved && !item.hasApiKey && item.baseUrl === value.baseUrl)
        const id = existing?.id ?? randomUUID()
        const base = label.trim().slice(0, 52) || '本机模型'
        let name = existing?.name ?? base
        for (let n = 2; profiles.some(item => item.id !== id && item.name === name); n++) name = base + ' (' + n + ')'
        this.transaction(() => {
            this.saveLlmSettings({...value, encryptedApiKey: null}, id, name, true)
            this.db.prepare('INSERT OR REPLACE INTO preferences (key, value) VALUES (?, ?)').run(key, id)
        })
        this.helperProfile = {pluginId, id}
    }

    saveLlmSettings(value: SavedLlmSettings, id: string | null, name: string, temporary = false) {
        this.transaction(() => {
            const target = id ?? randomUUID()
            if (this.db.prepare('SELECT 1 FROM llm_profiles WHERE name = ? AND id <> ?').get(name, target)) {
                throw new Error('配置名称已存在，请更换名称。')
            }
            this.db.prepare(`INSERT INTO llm_profiles (id, name, base_url, model, api_key, response_limit_mib)
                VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name,
                base_url = excluded.base_url, model = excluded.model, api_key = excluded.api_key,
                response_limit_mib = excluded.response_limit_mib`)
                .run(target, name, value.baseUrl, value.model, value.encryptedApiKey, value.responseLimitMiB)
            if (temporary && this.activeLlmProfileId() !== null) return
            if (!temporary && this.activeLlmProfileId() === null) this.activateLlmProfile(target)
            this.db.prepare("INSERT OR REPLACE INTO preferences (key, value) VALUES ('llm_summary_prompt', ?)").run(value.summaryPrompt)
            const {
                chatPrompt,
                connectionTestPrompt,
                dailyExtractPrompt,
                dailyGenerationPrompt,
                dailyInstructions,
                toolDescriptions
            } = value
            this.db.prepare("INSERT INTO preferences (key, value) VALUES ('llm_prompts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
                .run(JSON.stringify({
                    chatPrompt,
                    connectionTestPrompt,
                    dailyExtractPrompt,
                    dailyGenerationPrompt,
                    dailyInstructions,
                    toolDescriptions
                }))
        })
    }

    getAccount(): SavedAccount | null {
        return (this.db.prepare('SELECT username, cookies, target, last_login FROM account WHERE id = 1').get() as unknown as SavedAccount | undefined) ?? null
    }

    getResearchSettings(): SavedResearchSettings | null {
        const row = this.db.prepare(`SELECT search_depth             AS searchDepth,
                                            search_max_results       AS searchMaxResults,
                                            search_max_snippet_chars AS searchMaxSnippetChars,
                                            search_timeout_seconds   AS searchTimeoutSeconds,
                                            http_timeout_seconds     AS httpTimeoutSeconds,
                                            campus_max_content_chars AS campusMaxContentChars,
                                            research_max_tool_calls  AS researchMaxToolCalls,
                                            max_campus_pages         AS maxCampusPages,
                                            request_budget_seconds   AS requestBudgetSeconds,
                                            review_enabled           AS reviewEnabled,
                                            search_api_key           AS encryptedSearchApiKey
                                     FROM research_settings
                                     WHERE id = 1`).get() as unknown as (Omit<SavedResearchSettings, 'reviewEnabled'> & {
            reviewEnabled: number
        }) | undefined
        if (!row) return null
        return {...row, reviewEnabled: row.reviewEnabled === 1}
    }

    saveResearchSettings(value: SavedResearchSettings) {
        this.db.prepare(`INSERT INTO research_settings (id, search_depth, search_max_results, search_max_snippet_chars,
                                                        search_timeout_seconds, http_timeout_seconds,
                                                        campus_max_content_chars, research_max_tool_calls,
                                                        max_campus_pages, request_budget_seconds, review_enabled,
                                                        search_api_key)
                         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO
        UPDATE SET search_depth = excluded.search_depth,
            search_max_results = excluded.search_max_results,
            search_max_snippet_chars = excluded.search_max_snippet_chars,
            search_timeout_seconds = excluded.search_timeout_seconds,
            http_timeout_seconds = excluded.http_timeout_seconds,
            campus_max_content_chars = excluded.campus_max_content_chars,
            research_max_tool_calls = excluded.research_max_tool_calls,
            max_campus_pages = excluded.max_campus_pages,
            request_budget_seconds = excluded.request_budget_seconds,
            review_enabled = excluded.review_enabled,
            search_api_key = excluded.search_api_key`)
            .run(value.searchDepth, value.searchMaxResults, value.searchMaxSnippetChars, value.searchTimeoutSeconds,
                value.httpTimeoutSeconds, value.campusMaxContentChars, value.researchMaxToolCalls, value.maxCampusPages,
                value.requestBudgetSeconds, Number(value.reviewEnabled), value.encryptedSearchApiKey)
    }

    getResearchSources(username: string): ResearchSource[] {
        const rows = this.db.prepare('SELECT data FROM research_sources WHERE username = ? ORDER BY rowid').all(username) as {
            data: string
        }[]
        const parsed = rows.map(row => {
            try {
                return JSON.parse(row.data)
            } catch {
                return null
            }
        })
        return readResearchSources(parsed)
    }

    getResearchSource(username: string, id: string): ResearchSource | null {
        const row = this.db.prepare('SELECT data FROM research_sources WHERE username = ? AND source_id = ?').get(username, id)
        if (!row) return null
        try {
            const parsed = JSON.parse(String(row.data))
            return isResearchSource(parsed) ? parsed : null
        } catch {
            return null
        }
    }

    saveResearchSource(username: string, source: ResearchSource) {
        this.db.prepare(`INSERT INTO research_sources (username, source_id, data, updated_at)
                         VALUES (?, ?, ?, ?) ON CONFLICT(username, source_id) DO
        UPDATE SET data = excluded.data, updated_at = excluded.updated_at`)
            .run(username, source.id, JSON.stringify(source), new Date().toISOString())
        const count = this.db.prepare('SELECT COUNT(*) AS count FROM research_sources WHERE username = ?').get(username) as {
            count: number
        }
        if (count.count > 1000) {
            this.db.prepare(`DELETE
                             FROM research_sources
                             WHERE username = ?
                               AND rowid NOT IN (SELECT rowid
                                                 FROM research_sources
                                                 WHERE username = ?
                                                 ORDER BY rowid DESC
                                 LIMIT 1000)`)
                .run(username, username)
        }
    }

    clearResearchSources(username: string) {
        this.db.prepare('DELETE FROM research_sources WHERE username = ?').run(username)
    }

    getCampusTokens(username: string): Uint8Array | null {
        const row = this.db.prepare('SELECT encrypted_tokens AS encryptedTokens FROM campus_tokens WHERE username = ?').get(username)
        return row ? row.encryptedTokens as Uint8Array : null
    }

    saveCampusTokens(username: string, encrypted: Uint8Array) {
        this.db.prepare(`INSERT INTO campus_tokens (username, encrypted_tokens, updated_at)
                         VALUES (?, ?, ?) ON CONFLICT(username) DO
        UPDATE SET encrypted_tokens = excluded.encrypted_tokens,
            updated_at = excluded.updated_at`)
            .run(username, encrypted, new Date().toISOString())
    }

    clearCampusTokens(username: string) {
        this.db.prepare('DELETE FROM campus_tokens WHERE username = ?').run(username)
    }

    getMailConfiguration(username: string): Uint8Array | null {
        const row = this.db.prepare('SELECT encrypted_configuration AS configuration FROM mail_connections WHERE username = ?').get(username)
        return row ? row.configuration as Uint8Array : null
    }

    saveMailConfiguration(username: string, configuration: Uint8Array) {
        this.db.prepare('INSERT INTO mail_connections (username, encrypted_configuration) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET encrypted_configuration = excluded.encrypted_configuration').run(username, configuration)
    }

    clearMailConfiguration(username: string) {
        this.db.prepare('DELETE FROM mail_connections WHERE username = ?').run(username)
    }

    listMailDraftIds(username: string): string[] {
        return (this.db.prepare('SELECT id FROM mail_drafts WHERE username = ? ORDER BY updated_at DESC LIMIT 1000').all(username) as {
            id: string
        }[]).map(row => row.id)
    }

    getMailDraft(username: string, id: string): Uint8Array | null {
        return (this.db.prepare('SELECT encrypted_data AS encryptedData FROM mail_drafts WHERE username = ? AND id = ?').get(username, id)?.encryptedData as Uint8Array | undefined) ?? null
    }

    saveMailDraft(username: string, id: string, value: Uint8Array, updatedAt: string) {
        this.db.prepare('INSERT INTO mail_drafts (username,id,encrypted_data,updated_at) VALUES (?,?,?,?) ON CONFLICT(username,id) DO UPDATE SET encrypted_data=excluded.encrypted_data,updated_at=excluded.updated_at').run(username, id, value, updatedAt)
    }

    deleteMailDraft(username: string, id: string) {
        this.db.prepare('DELETE FROM mail_drafts WHERE username=? AND id=?').run(username, id)
    }

    getMailSend(username: string, id: string): Uint8Array | null {
        return (this.db.prepare('SELECT encrypted_data AS encryptedData FROM mail_sends WHERE username=? AND id=?').get(username, id)?.encryptedData as Uint8Array | undefined) ?? null
    }

    saveMailSend(username: string, id: string, value: Uint8Array) {
        this.db.prepare('INSERT INTO mail_sends (username,id,encrypted_data) VALUES (?,?,?) ON CONFLICT(username,id) DO UPDATE SET encrypted_data=excluded.encrypted_data').run(username, id, value)
    }

    saveAccount(account: SavedAccount) {
        this.db.prepare(`INSERT INTO account (id, username, cookies, target, last_login)
                         VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO
        UPDATE SET username = excluded.username, cookies = excluded.cookies,
            target = excluded.target, last_login = excluded.last_login`).run(account.username, account.cookies, account.target, account.last_login)
    }

    clearAccount() {
        this.db.exec('DELETE FROM account; DELETE FROM timetable_cache; PRAGMA wal_checkpoint(TRUNCATE);')
    }

    getTimetable(username: string, kind: Timetable['kind']): Timetable | null {
        const row = this.db.prepare('SELECT data FROM timetable_cache WHERE username = ? AND kind = ?').get(username, kind)
        if (!row) return null
        try {
            const timetable = JSON.parse(String(row.data)) as Timetable
            if (timetable.startDate) timetable.startDate = weekStartDate(timetable.startDate)
            return timetable
        } catch {
            return null
        }
    }

    saveTimetable(username: string, timetable: Timetable) {
        this.db.prepare('INSERT INTO timetable_cache (username, kind, data) VALUES (?, ?, ?) ON CONFLICT(username, kind) DO UPDATE SET data = excluded.data')
            .run(username, timetable.kind, JSON.stringify(timetable))
        this.agendaChanged(username)
    }

    getTheme(): Theme | null {
        const value = this.db.prepare("SELECT value FROM preferences WHERE key = 'theme'").get()?.value
        return value === 'light' || value === 'dark' || value === 'auto' ? value : null
    }

    getCloseAction(): CloseAction {
        const value = this.db.prepare("SELECT value FROM preferences WHERE key = 'close_action'").get()?.value
        return isCloseAction(value) ? value : 'tray'
    }

    getGithubProxy() {
        const value = this.db.prepare("SELECT value FROM preferences WHERE key = 'github_proxy'").get()?.value
        return normalizeGithubProxy(value) ?? githubProxies[0]
    }

    setGithubProxy(proxy: string) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('github_proxy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(proxy)
    }

    getPluginWidgetPreferences(pluginId: string, id: string): WidgetPreferences | null {
        const value = this.db.prepare('SELECT value FROM preferences WHERE key = ?').get(`widget:${pluginId}:${id}`)?.value
        try {
            if (!value) return null
            const parsed: unknown = JSON.parse(String(value))
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
            const data = parsed as Partial<WidgetPreferences>
            return validWidgetBounds(data.bounds) ? {
                visible: data.visible === true, locked: data.locked === true,
                alwaysOnTop: data.alwaysOnTop === true, bounds: data.bounds
            } : null
        } catch {
            return null
        }
    }

    setPluginWidgetPreferences(pluginId: string, id: string, settings: WidgetPreferences) {
        this.db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .run(`widget:${pluginId}:${id}`, JSON.stringify(settings))
    }

    removePluginWidgetPreferences(pluginId: string) {
        this.db.prepare('DELETE FROM preferences WHERE key LIKE ?').run(`widget:${pluginId}:%`)
    }

    getSidebarItems(pluginPageIds: readonly string[]): SidebarItem[] {
        const value = this.db.prepare("SELECT value FROM preferences WHERE key = 'sidebar_items'").get()?.value
        try {
            return normalizeSidebarItems(value ? JSON.parse(String(value)) : undefined, pluginPageIds)
        } catch {
            return normalizeSidebarItems(undefined, pluginPageIds)
        }
    }

    getNoticeRefreshInterval(): NoticeRefreshInterval {
        const value = Number(this.db.prepare("SELECT value FROM preferences WHERE key = 'notice_refresh_interval'").get()?.value)
        return isNoticeRefreshInterval(value) ? value : 0
    }

    getCalendarDefaultReminder(): CalendarReminderMinutes {
        const stored = this.db.prepare("SELECT value FROM preferences WHERE key = 'calendar_default_reminder'").get()?.value
        const value = stored === undefined ? undefined : Number(stored)
        return isCalendarReminderMinutes(value) ? value : 30
    }

    getTodoDefaultReminder(): CalendarReminderMinutes {
        const stored = this.db.prepare("SELECT value FROM preferences WHERE key = 'todo_default_reminder'").get()?.value
        const value = stored === undefined ? undefined : Number(stored)
        return isCalendarReminderMinutes(value) ? value : 120
    }

    setTodoDefaultReminder(minutes: CalendarReminderMinutes) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('todo_default_reminder', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(String(minutes))
    }

    setCalendarDefaultReminder(minutes: CalendarReminderMinutes) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('calendar_default_reminder', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(String(minutes))
    }

    getNoticeReminderMode(): NoticeReminderMode {
        const value = this.db.prepare("SELECT value FROM preferences WHERE key = 'notice_reminder_mode'").get()?.value
        return isNoticeReminderMode(value) ? value : 'all'
    }

    setNoticeReminderMode(mode: NoticeReminderMode) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('notice_reminder_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(mode)
    }

    getNoticeAutoSummary(): boolean {
        return this.db.prepare("SELECT value FROM preferences WHERE key = 'notice_auto_summary'").get()?.value === 'true'
    }

    setNoticeAutoSummary(enabled: boolean) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('notice_auto_summary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(String(enabled))
    }

    setNoticeRefreshInterval(interval: NoticeRefreshInterval) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('notice_refresh_interval', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(String(interval))
    }

    setCloseAction(action: CloseAction) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('close_action', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(action)
    }

    setSidebarItems(items: SidebarItem[]) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('sidebar_items', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(JSON.stringify(items))
    }

    getChatConversation(username: string): string | null {
        const row = this.db.prepare('SELECT data FROM chat_conversations WHERE username = ?').get(username)
        return row ? String(row.data) : null
    }

    saveChatConversation(username: string, data: string) {
        this.db.prepare('INSERT INTO chat_conversations (username, data) VALUES (?, ?) ON CONFLICT(username) DO UPDATE SET data = excluded.data')
            .run(username, data)
    }

    getCalendarEvents(username: string): CalendarEvent[] {
        return this.db.prepare('SELECT data FROM calendar_events WHERE username = ? ORDER BY id').all(username)
            .map(row => JSON.parse(String(row.data)) as CalendarEvent)
    }

    hasCalendarEvent(username: string, id: string) {
        return !!this.db.prepare('SELECT 1 FROM calendar_events WHERE username = ? AND id = ?').get(username, id)
    }

    calendarReminderDelivered(username: string, id: string, remindAt: number): boolean {
        return !!this.db.prepare('SELECT 1 FROM calendar_reminder_deliveries WHERE username = ? AND event_id = ? AND remind_at = ?')
            .get(username, id, remindAt)
    }

    markCalendarReminderDelivered(username: string, id: string, remindAt: number) {
        this.db.prepare(`INSERT INTO calendar_reminder_deliveries (username, event_id, remind_at)
                         VALUES (?, ?, ?) ON CONFLICT(username, event_id) DO
        UPDATE SET remind_at = excluded.remind_at`).run(username, id, remindAt)
    }

    clearCalendarReminderDelivery(username: string, id: string, remindAt: number) {
        this.db.prepare('DELETE FROM calendar_reminder_deliveries WHERE username = ? AND event_id = ? AND remind_at = ?')
            .run(username, id, remindAt)
    }

    saveCalendarEvent(username: string, event: CalendarEvent) {
        this.db.prepare('INSERT INTO calendar_events (username, id, data) VALUES (?, ?, ?) ON CONFLICT(username, id) DO UPDATE SET data = excluded.data')
            .run(username, event.id, JSON.stringify(event))
        this.agendaChanged(username)
    }

    getCalendarEvent(username: string, id: string): CalendarEvent | null {
        const row = this.db.prepare('SELECT data FROM calendar_events WHERE username = ? AND id = ?').get(username, id)
        return row ? JSON.parse(String(row.data)) as CalendarEvent : null
    }

    removeCalendarEvent(username: string, id: string) {
        this.db.prepare('DELETE FROM calendar_events WHERE username = ? AND id = ?').run(username, id)
        this.agendaChanged(username)
    }

    setTheme(theme: Theme) {
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(theme)
    }

    getMessagePreferences(): MessagePreferences {
        const row = this.db.prepare('SELECT value FROM preferences WHERE key = ?').get(this.messagePreferencesKey())
        if (!row) return emptyMessagePreferences()
        const result = validateMessagePreferences(JSON.parse(String(row.value)))
        if (!result.ok) throw new Error('Invalid saved message preferences')
        return result.data
    }

    setMessagePreferences(input: MessagePreferences): MessagePreferences {
        const result = validateMessagePreferences(input)
        if (!result.ok) throw new Error(result.error)
        this.db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            .run(this.messagePreferencesKey(), JSON.stringify(result.data))
        return result.data
    }

    hasUnreadNotices(username: string): boolean {
        return !!this.db.prepare(`SELECT 1
                                  FROM notices n
                                           JOIN message_sources s ON s.id = n.source_id
                                  WHERE s.enabled = 1
                                    AND NOT EXISTS (SELECT 1
                                                    FROM notice_reads r
                                                    WHERE r.username = ?
                                                      AND r.source_id = n.source_id
                                                      AND r.url = n.url)
                                      LIMIT 1`).get(username)
    }

    getNotices(username = this.getAccount()?.username ?? '', summaryKey = ''): NoticeList {
        const rows = this.db.prepare(`SELECT n.url,
                                             n.title,
                                             n.published,
                                             n.source_id AS sourceId,
                                             s.name      AS sourceName,
                                             r.url IS NOT NULL AS read,
                                             NULLIF(NULLIF(COALESCE(choice.relevance, summary.relevance), 'none'), '') AS relevance
                                      FROM notices n
                                          JOIN message_sources s
                                      ON s.id = n.source_id
                                          LEFT JOIN notice_reads r ON r.source_id = n.source_id AND r.url = n.url AND r.username = ?
                                          LEFT JOIN notice_relevance_choices choice ON choice.source_id = n.source_id AND choice.url = n.url AND choice.username = ?
                                          LEFT JOIN notice_summary_cache summary ON summary.source_id = n.source_id AND summary.url = n.url AND summary.cache_key = ?
                                      WHERE s.enabled = 1
                                      ORDER BY n.published
                                          DESC, n.title, n.source_id`).all(username, username, summaryKey) as unknown as (Omit<Notice, 'read'> & {
            read: number
        })[]
        const items = rows.map(row => ({...row, read: !!row.read}))
        const sources = this.getSources()
        const updatedAt = sources.flatMap(source => source.enabled && source.updatedAt ? [source.updatedAt] : []).sort().at(-1) ?? null
        return {items, updatedAt, sources}
    }

    hasNotice(url: string, sourceId: string) {
        return !!this.db.prepare('SELECT 1 FROM notices WHERE url = ? AND source_id = ?').get(url, sourceId)
    }

    getNotice(sourceId: string, url: string, username = this.getAccount()?.username ?? ''): Notice | null {
        const row = this.db.prepare(`SELECT n.url,
                                            n.title,
                                            n.published,
                                            n.source_id AS sourceId,
                                            s.name      AS sourceName,
                                            r.url IS NOT NULL AS read
                                     FROM notices n
                                         JOIN message_sources s
                                     ON s.id = n.source_id
                                         LEFT JOIN notice_reads r ON r.source_id = n.source_id AND r.url = n.url AND r.username = ?
                                     WHERE n.source_id = ?
                                       AND n.url = ?`).get(username, sourceId, url) as unknown as (Omit<Notice, 'read'> & {
            read: number
        }) | undefined
        return row ? {...row, read: !!row.read} : null
    }

    markNoticeRead(username: string, sourceId: string, url: string) {
        this.db.prepare(`INSERT INTO notice_reads (username, source_id, url)
                         VALUES (?, ?,
                                 ?) ON CONFLICT(username, source_id, url) DO NOTHING`).run(username, sourceId, url)
    }

    markNoticesRead(username: string, notices: NoticeRef[]) {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            for (const notice of notices) this.markNoticeRead(username, notice.sourceId, notice.url)
            this.db.exec('COMMIT')
        } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
        }
    }

    getNoticeRelevanceChoice(username: string, sourceId: string, url: string): NoticeRelevanceChoice | null {
        const row = this.db.prepare('SELECT relevance FROM notice_relevance_choices WHERE username = ? AND source_id = ? AND url = ?')
            .get(username, sourceId, url)
        return row ? row.relevance as NoticeRelevanceChoice : null
    }

    setNoticeRelevanceChoice(username: string, sourceId: string, url: string, relevance: NoticeRelevanceChoice) {
        this.db.prepare(`INSERT INTO notice_relevance_choices (username, source_id, url, relevance)
                         VALUES (?, ?, ?, ?) ON CONFLICT(username, source_id, url) DO
        UPDATE SET relevance = excluded.relevance`)
            .run(username, sourceId, url, relevance)
    }

    noticeBodyDigest(ref: NoticeRef): string | undefined {
        return this.db.prepare('SELECT digest FROM notice_body_fingerprints WHERE source_id = ? AND url = ?').get(ref.sourceId, ref.url)?.digest as string | undefined
    }

    observeNoticeBody(ref: NoticeRef, digest: string) {
        this.transaction(() => {
            if (this.noticeBodyDigest(ref) !== digest) {
                this.db.prepare('DELETE FROM notice_summary_cache WHERE source_id = ? AND url = ?').run(ref.sourceId, ref.url)
            }
            this.db.prepare(`INSERT INTO notice_body_fingerprints (source_id, url, digest, checked_at)
                             VALUES (?, ?, ?, ?) ON CONFLICT(source_id, url) DO
            UPDATE SET digest = excluded.digest, checked_at = excluded.checked_at`)
                .run(ref.sourceId, ref.url, digest, Date.now())
        })
    }

    getNoticeSummary(sourceId: string, url: string, cacheKey: string): {
        model: string;
        summary: string;
        checkedAt: number;
        relevance: string
    } | null {
        return this.db.prepare(`SELECT model, summary, relevance, COALESCE(checked_at, 0) AS checkedAt
                                FROM notice_summary_cache
                                         LEFT JOIN notice_body_fingerprints USING (source_id, url)
                                WHERE source_id = ?
                                  AND url = ?
                                  AND cache_key = ?`)
            .get(sourceId, url, cacheKey) as unknown as {
            model: string;
            summary: string;
            checkedAt: number;
            relevance: string
        } | undefined ?? null
    }

    saveNoticeSummary(sourceId: string, url: string, cacheKey: string, model: string, summary: string,
                      relevance: string) {
        this.db.prepare(`INSERT INTO notice_summary_cache (source_id, url, cache_key, model, summary, relevance, created_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(source_id, url, cache_key) DO
        UPDATE SET model = excluded.model,
            summary = excluded.summary,
            relevance = excluded.relevance,
            created_at = excluded.created_at`)
            .run(sourceId, url, cacheKey, model, summary, relevance, new Date().toISOString())
    }

    saveNotices(items: ParsedNotice[], sourceId: string, expectedRevision?: number, listUrl?: string) {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            const source = this.getSource(sourceId)
            if (!source?.enabled || (expectedRevision !== undefined && source.revision !== expectedRevision)) {
                this.db.exec('ROLLBACK')
                return false
            }
            const insert = this.db.prepare(`INSERT INTO notices (source_id, url, title, published)
                                            VALUES (?, ?, ?, ?) ON CONFLICT(source_id, url) DO
            UPDATE SET title = excluded.title, published = excluded.published`)
            for (const item of items) {
                insert.run(sourceId, item.url, item.title, item.published)
            }
            this.db.prepare('UPDATE message_sources SET updated_at = ?, last_error = NULL, list_url = COALESCE(?, list_url) WHERE id = ?')
                .run(new Date().toISOString(), listUrl ?? null, sourceId)
            this.db.prepare(`DELETE
                             FROM notices
                             WHERE source_id = ?
                               AND url NOT IN
                                   (SELECT url FROM notices WHERE source_id = ? ORDER BY published DESC, title
                                 LIMIT 200)`).run(sourceId, sourceId)
            this.db.exec('COMMIT')
            return true
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error
        }
    }

    getSources(): MessageSource[] {
        const saved = this.db.prepare("SELECT value FROM preferences WHERE key = 'source_order'").get()
        const ids = saved ? JSON.parse(saved.value as string) as string[] : []
        const rank = new Map(ids.map((id, index) => [id, index]))
        return (this.db.prepare(`SELECT id,
                                        name,
                                        url,
                                        enabled,
                                        revision,
                                        list_url   AS listUrl,
                                        updated_at AS updatedAt,
                                        last_error AS lastError
                                 FROM message_sources
                                 ORDER BY rowid`).all()
            .map(row => ({...row, enabled: row.enabled === 1})) as unknown as MessageSource[])
            .sort((a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length) ||
                (defaultSourceRank.get(a.id) ?? defaultSources.length) -
                (defaultSourceRank.get(b.id) ?? defaultSources.length))
    }

    reorderSources(ids: SourceId[]): MessageSource[] {
        const sources = this.getSources()
        if (ids.length !== sources.length || new Set(ids).size !== ids.length ||
            ids.some(id => !sources.some(source => source.id === id))) throw new Error('消息来源排序无效。')
        this.db.prepare("INSERT INTO preferences (key, value) VALUES ('source_order', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .run(JSON.stringify(ids))
        return this.getSources()
    }

    getSource(id: string): MessageSource | undefined {
        return this.getSources().find(source => source.id === id)
    }

    setSourceEnabled(id: SourceId, enabled: boolean): MessageSource[] {
        this.db.prepare('UPDATE message_sources SET enabled = ?, revision = revision + 1, last_error = NULL WHERE id = ? AND enabled <> ?').run(Number(enabled), id, Number(enabled))
        return this.getSources()
    }

    setSourceError(id: string, revision: number, error: string) {
        this.db.prepare('UPDATE message_sources SET last_error = ? WHERE id = ? AND revision = ? AND enabled = 1')
            .run(error.slice(0, 500), id, revision)
    }

    close() {
        this.db.close()
    }

    private agendaChanged(username: string) {
        this.afterCommit(() => this.onAgendaChanged?.(username))
    }

    private messagePreferencesKey() {
        const username = this.getAccount()?.username
        return username ? `message_preferences:${username}` : 'guest_message_preferences'
    }

    private initializeSources() {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            const insert = this.db.prepare(`INSERT INTO message_sources (id, name, url, enabled)
                                            VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
            for (const source of defaultSources) {
                insert.run(source.id, source.name, source.url, Number(source.enabled))
            }
            this.db.exec('COMMIT')
        } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
        }
    }
}
