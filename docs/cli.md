# fdunav CLI

## 用法

| 形式                                 | 说明                                                           |
|--------------------------------------|----------------------------------------------------------------|
| `fdunav <模块> <操作>`               | 无参数调用                                                     |
| `fdunav <模块> <操作> --json <JSON>` | 直接传入 JSON                                                  |
| `fdunav <模块> <操作> --file <路径>` | 从文件读取 JSON                                                |
| `fdunav <模块> <操作> --stdin`       | 从标准输入读取 JSON                                            |
| `fdunav commands`                    | 列出全部业务命令                                               |
| `fdunav --help`                      | 显示帮助                                                       |
| `fdunav --version`                   | 显示版本                                                       |
| 标量参数                             | 传 JSON 字面量：`--json '"文本"'`、`--json 123`、`--json true` |

| 输出                       | 退出码 |
|----------------------------|--------|
| `{"ok":true,"data":…}`     | 0      |
| `{"ok":false,"error":"…"}` | 1      |
| 参数或 JSON 格式错误       | 2      |

## account

| 命令             | 参数                                   | 返回           |
|------------------|----------------------------------------|----------------|
| `account state`  | —                                      | `AccountState` |
| `account login`  | `{username: string, password: string}` | `AccountState` |
| `account verify` | —                                      | `AccountState` |
| `account logout` | —                                      | `AccountState` |

## app

| 命令                  | 参数 | 返回                                    |
|-----------------------|------|-----------------------------------------|
| `app info`            | —    | `{version: string, repository: string}` |
| `app open-repository` | —    | `null`                                  |
| `app quit`            | —    | `null`                                  |

## calendar

| 命令                  | 参数                 | 返回                                                               |
|-----------------------|----------------------|--------------------------------------------------------------------|
| `calendar list`       | —                    | `CalendarEvent[]`                                                  |
| `calendar save`       | `CalendarEventInput` | `CalendarEvent`                                                    |
| `calendar remove`     | `string`（日程 ID）  | `null`                                                             |
| `calendar sync-exams` | —                    | `{added: number, updated: number, removed: number, total: number}` |

## daily

| 命令              | 参数                                                                                  | 返回            |
|-------------------|---------------------------------------------------------------------------------------|-----------------|
| `daily settings`  | —                                                                                     | `DailySettings` |
| `daily configure` | `{sources: string[], previousSources?: string[]}`（提供原选择时，仅更新已改动的来源） | `null`          |
| `daily view`      | 可选日期字符串 `YYYY-MM-DD`。省略时读取当前实时视图                                   | `DailyView`     |
| `daily generate`  | —                                                                                     | 完成时为 `null` |
| `daily cancel`    | —                                                                                     | `null`          |
| `daily decide`    | `{ids: string[], state: "ignored" / "pending"}`                                       | `null`          |
| `daily confirm`   | `{ids: string[], kind: "event" / "todo", draft: CalendarEventInput / TodoInput}`      | `null`          |

## campus-card

| 命令                       | 参数                        | 返回                                   |
|----------------------------|-----------------------------|----------------------------------------|
| `campus-card open-records` | —                           | `null`                                 |
| `campus-card balance`      | `boolean`（强制刷新，可选） | `{balance: string, updatedAt: string}` |

## chat

| 命令                  | 参数                                                  | 返回                                       |
|-----------------------|-------------------------------------------------------|--------------------------------------------|
| `chat get`            | —                                                     | `ChatState`                                |
| `chat create-session` | —                                                     | `ChatState`                                |
| `chat select-session` | `string`（会话 ID）                                   | `ChatState`                                |
| `chat rename-session` | `{id: string, title: string}`                         | `ChatState`                                |
| `chat delete-session` | `string`（会话 ID）                                   | `ChatState`                                |
| `chat send`           | `{text: string, sourceMode: "auto" / "web" / "all"}`  | `ChatState`（回复在后台继续）              |
| `chat retry`          | `{turnId: string, text: string}`                      | `ChatState`                                |
| `chat cancel`         | —                                                     | `null`                                     |
| `chat clear`          | —                                                     | `ChatState`                                |
| `chat decide-summary` | `{turnId: string, requestId: string, allow: boolean}` | `ChatState`                                |
| `chat decide-action`  | `{turnId: string, requestId: string, allow: boolean}` | `ChatState`                                |
| `chat trace`          | `string`（turnId）                                    | `ChatTraceEvent[]`                         |
| `chat trace-event`    | `{turnId: string, eventId: string}`                   | `ChatTraceEvent`                           |
| `chat session-trace`  | —                                                     | `SessionTraceTurn[]`                       |
| `chat usage`          | —                                                     | `{today: UsageTotals, month: UsageTotals}` |
| `chat undo`           | `{turnId: string, requestId: string}`                 | `ChatState`                                |
| `chat open-source`    | `string`（URL）                                       | `null`                                     |

## library

| 命令               | 参数                        | 返回                                                                             |
|--------------------|-----------------------------|----------------------------------------------------------------------------------|
| `library crowding` | `boolean`（强制刷新，可选） | `{items: {id: string, name: string, count: number / null}[], updatedAt: string}` |

## llm

| 命令              | 参数               | 返回                  |
|-------------------|--------------------|-----------------------|
| `llm get`         | —                  | `LlmSettings`         |
| `llm save`        | `LlmSettingsInput` | `LlmSettings`         |
| `llm set-enabled` | `boolean`          | `LlmSettings`         |
| `llm test`        | `LlmSettingsInput` | `{elapsedMs: number}` |
| `llm models`      | `LlmSettingsInput` | `string[]`            |

## mail

| 命令                       | 参数                                                              | 返回                                                                                       |
|----------------------------|-------------------------------------------------------------------|--------------------------------------------------------------------------------------------|
| `mail accounts`            | —                                                                 | `MailAccount[]`                                                                            |
| `mail save-account`        | `MailAccountInput`                                                | `MailAccount`                                                                              |
| `mail test-account`        | `MailAccountInput`                                                | `{smtp: boolean}`                                                                          |
| `mail cancel-setup`        | —                                                                 | `null`                                                                                     |
| `mail set-agent-access`    | `{id: string, enabled: boolean}`                                  | `MailAccount`                                                                              |
| `mail remove-account`      | `string`（账号 ID）                                               | `null`                                                                                     |
| `mail folders`             | `string[]`（账号 ID，可省略）                                     | `{folders: MailFolder[], errors: {accountId: string, address: string, message: string}[]}` |
| `mail messages`            | `MailQuery`                                                       | `MailPage`                                                                                 |
| `mail overview`            | `boolean`（强制刷新，可选）                                       | `MailOverview`                                                                             |
| `mail message`             | `{id: string, markRead?: boolean}`                                | `MailMessage`                                                                              |
| `mail set-flags`           | `{id: string, read?: boolean, starred?: boolean}`                 | `null`                                                                                     |
| `mail trash`               | `string`（邮件 ID）                                               | `null`                                                                                     |
| `mail download-attachment` | `{id: string, part: string, path: string}`（`path` 须为绝对路径） | `{saved: boolean, path?: string}`                                                          |
| `mail read-attachment`     | `{id: string, part: string, forForward?: boolean}`                | `{data: string, name: string, type: string}`                                               |
| `mail drafts`              | —                                                                 | `MailDraftSummary[]`                                                                       |
| `mail draft`               | `string`（草稿 ID）                                               | `MailDraft`                                                                                |
| `mail save-draft`          | `MailDraft`                                                       | `MailDraftSummary`                                                                         |
| `mail release-draft`       | `string`（草稿 ID）                                               | `MailDraft`                                                                                |
| `mail delete-draft`        | `string`（草稿 ID）                                               | `null`                                                                                     |
| `mail send`                | `{draft: MailDraft, requestId: string}`                           | `{status: "sent" / "unknown", message: string, messageId: string / null}`                  |
| `mail open-link`           | `string`（HTTP/HTTPS 链接）                                       | `null`                                                                                     |

## memory

| 命令                 | 参数                               | 返回             |
|----------------------|------------------------------------|------------------|
| `memory get`         | —                                  | `MemoryState`    |
| `memory set-enabled` | `boolean`                          | `MemoryState`    |
| `memory save`        | `MemoryInput & {id: string}`       | `MemoryState`    |
| `memory remove`      | `string`（记忆 ID）                | `MemoryState`    |
| `memory export`      | —                                  | `string`（JSON） |
| `memory import`      | `{json: string, username: string}` | `MemoryState`    |

## notices

| 命令                          | 参数                                                    | 返回                                         |
|-------------------------------|---------------------------------------------------------|----------------------------------------------|
| `notices unread-state`        | —                                                       | `{username: string / null, unread: boolean}` |
| `notices summary-queue`       | —                                                       | `SummaryTask[]`                              |
| `notices enqueue-summaries`   | `NoticeRef[]`（1–200 条）                               | `null`                                       |
| `notices cancel-summaries`    | `string[]`（任务 ID）                                   | `null`                                       |
| `notices clear-summary-queue` | —                                                       | `null`                                       |
| `notices remove-summaries`    | `string[]`（任务 ID）                                   | `null`                                       |
| `notices get`                 | `NoticeRef`                                             | `Notice`                                     |
| `notices set-relevance`       | `NoticeRef & {relevance: "related" / "maybe" / "none"}` | `"related" / "maybe" / null`                 |
| `notices mark-read`           | `NoticeRef`                                             | `null`                                       |
| `notices mark-many-read`      | `NoticeRef[]`                                           | `null`                                       |
| `notices list`                | `boolean`（强制刷新，可选）                             | `NoticeList`                                 |
| `notices detail`              | `NoticeRef`                                             | `NoticeDetail`                               |
| `notices summary`             | `NoticeRef & {force?: boolean}`                         | `NoticeSummary`                              |
| `notices image`               | `NoticeRef & {imageUrl: string}`                        | `string`（data URL）                         |
| `notices open-source`         | `NoticeRef`                                             | `null`                                       |
| `notices open-attachment`     | `NoticeRef & {urlToOpen: string}`                       | `null`                                       |

## plugins

| 命令                         | 参数                                                                   | 返回                             |
|------------------------------|------------------------------------------------------------------------|----------------------------------|
| `plugins get`                | —                                                                      | `PluginState`                    |
| `plugins reload`             | —                                                                      | `PluginState`                    |
| `plugins market`             | `boolean`（强制刷新，可选）                                            | `MarketState`                    |
| `plugins stars`              | `string`（GitHub 仓库 URL）                                            | `number / null`                  |
| `plugins install-market`     | `{id: string}`                                                         | `PluginState`                    |
| `plugins cancel-install`     | —                                                                      | `null`                           |
| `plugins has-readme`         | `string`（插件 ID）                                                    | `boolean`                        |
| `plugins readme`             | `{id: string}`                                                         | `{name, markdown, repo?} / null` |
| `plugins open-link`          | `string`（HTTP 或 HTTPS 链接）                                         | `null`                           |
| `plugins tasks.start`        | `{pluginId, type, input?}`                                             | `{taskId: string}`               |
| `plugins tasks.list`         | `string`（插件 ID）                                                    | `TaskSnapshot[]`                 |
| `plugins tasks.get`          | `{pluginId, taskId}`                                                   | `TaskSnapshot / null`            |
| `plugins tasks.cancel`       | `{pluginId, taskId}`                                                   | `{requested: boolean}`           |
| `plugins tasks.take`         | `string`（插件 ID）                                                    | `{taskId, type, input?} / null`  |
| `plugins tasks.progress`     | `{pluginId, taskId, progress: {step, total, label?, nextAt?}}`         | `null`                           |
| `plugins tasks.finish`       | `{pluginId, taskId, result?, error?}`                                  | `null`                           |
| `plugins install-directory`  | `string`（绝对路径）                                                   | `PluginState`                    |
| `plugins install-archive`    | `string`（绝对路径）                                                   | `PluginState`                    |
| `plugins install-url`        | `string`（URL）                                                        | `PluginState`                    |
| `plugins set-enabled`        | `{id: string, enabled: boolean}`                                       | `PluginState`                    |
| `plugins select-application` | `string / null`                                                        | `PluginState`                    |
| `plugins remove`             | `string`（插件 ID）                                                    | `PluginState`                    |
| `plugins open-manager`       | `{tab?: "local" / "market", reload?: boolean, host?: boolean}`（可选） | `null`                           |
| `plugins enter-safe-mode`    | —                                                                      | `null`                           |
| `plugins exit-safe-mode`     | —                                                                      | `PluginState`                    |
| `plugins storage-get`        | `{id: string, key: string}`                                            | JSON 值，键不存在时为 `null`     |
| `plugins storage-set`        | `{id: string, key: string, value: JSON}`                               | `null`                           |
| `plugins storage-delete`     | `{id: string, key: string}`                                            | `null`                           |
| `plugins storage-clear`      | `{id: string}`                                                         | `null`                           |
| `plugins storage-keys`       | `{id: string}`                                                         | `string[]`                       |

## preferences

| 命令                       | 参数                        | 返回                               |
|----------------------------|-----------------------------|------------------------------------|
| `preferences get-theme`    | —                           | `"light" / "dark" / "auto" / null` |
| `preferences set-theme`    | `"light" / "dark" / "auto"` | `Theme`                            |
| `preferences get-messages` | —                           | `MessagePreferences`               |
| `preferences set-messages` | `MessagePreferences`        | `MessagePreferences`               |

## research

| 命令                     | 参数                                | 返回               |
|--------------------------|-------------------------------------|--------------------|
| `research get`           | —                                   | `ResearchSettings` |
| `research save`          | `ResearchSettingsInput`             | `ResearchSettings` |
| `research campus-login`  | `{email: string, password: string}` | `CampusState`      |
| `research campus-logout` | —                                   | `CampusState`      |

## settings

| 命令                                     | 参数                                  | 返回                   |
|------------------------------------------|---------------------------------------|------------------------|
| `settings get-general`                   | —                                     | `GeneralSettings`      |
| `settings set-launch-at-login`           | `boolean`                             | `GeneralSettings`      |
| `settings set-close-action`              | `"tray" / "quit"`                     | `GeneralSettings`      |
| `settings set-sidebar`                   | `SidebarItem[]`                       | `GeneralSettings`      |
| `settings get-notifications`             | —                                     | `NotificationSettings` |
| `settings set-todo-default-reminder`     | `number`（提醒时间）                  | `NotificationSettings` |
| `settings set-calendar-default-reminder` | `number`（提醒时间）                  | `NotificationSettings` |
| `settings set-notice-reminder-mode`      | `"related" / "maybe" / "all" / "off"` | `NotificationSettings` |
| `settings set-notice-refresh-interval`   | `0 / 15 / 30 / 60`                    | `NotificationSettings` |
| `settings set-notice-auto-summary`       | `boolean`                             | `NotificationSettings` |

## sources

| 命令                  | 参数                             | 返回              |
|-----------------------|----------------------------------|-------------------|
| `sources list`        | —                                | `MessageSource[]` |
| `sources reorder`     | `string[]`（全部来源 ID）        | `MessageSource[]` |
| `sources set-enabled` | `{id: string, enabled: boolean}` | `MessageSource[]` |

## timetable

| 命令                       | 参数                                       | 返回               |
|----------------------------|--------------------------------------------|--------------------|
| `timetable cached`         | —                                          | `Timetable / null` |
| `timetable get`            | `{refresh?: boolean, semesterId?: string}` | `Timetable`        |
| `timetable open-syllabus`  | `string`（课程 ID）                        | `null`             |
| `timetable open-replay`    | `string`（课程 ID）                        | `null`             |
| `timetable set-start-date` | `string`（`YYYY-MM-DD`，第一周星期日）     | `Timetable`        |

## treehole

| 命令                         | 参数                                                                          | 返回          |
|------------------------------|-------------------------------------------------------------------------------|---------------|
| `treehole posts`             | 可选分页时间。省略或 `null` 读取首页                                          | 帖子列表      |
| `treehole search-candidates` | `{query: string, accurate: boolean, offset: number, endTime?: number / null}` | 搜索结果      |
| `treehole floors`            | `{id: number, offset: number}`                                                | 楼层列表      |
| `treehole image`             | HTTPS 图片地址字符串                                                          | 图片 data URL |

## todos

| 命令                   | 参数                          | 返回                                               |
|------------------------|-------------------------------|----------------------------------------------------|
| `todos list`           | —                             | `Todo[]`                                           |
| `todos sync-elearning` | `boolean`（交互式登录，可选） | `{todos: Todo[], total: number, syncedAt: string}` |
| `todos open-elearning` | `string`（待办 ID）           | `null`                                             |
| `todos save`           | `TodoInput`                   | `Todo`                                             |
| `todos remove`         | `string`（待办 ID）           | `null`                                             |

## weather

| 命令               | 参数                        | 返回              |
|--------------------|-----------------------------|-------------------|
| `weather forecast` | `boolean`（强制刷新，可选） | `WeatherForecast` |

## commands

| 命令       | 参数 | 返回                           |
|------------|------|--------------------------------|
| `commands` | —    | `string[]`（空格分隔的命令名） |

## 类型

### AccountState

| 字段        | 类型                                                    | 必填 | 说明     |
|-------------|---------------------------------------------------------|------|----------|
| `username`  | `string / null`                                         | 是   | 学号     |
| `status`    | `"signed-out" / "signed-in" / "unverified" / "expired"` | 是   | 登录状态 |
| `lastLogin` | `string / null`                                         | 是   | ISO 时间 |
| `message`   | `string`                                                | 是   | 状态说明 |

### CalendarEventInput

| 字段              | 类型      | 必填 | 说明                              |
|-------------------|-----------|------|-----------------------------------|
| `id`              | `string`  | 否   | UUID；省略时新建                  |
| `title`           | `string`  | 是   | 1–200 字符                        |
| `startDate`       | `string`  | 是   | `YYYY-MM-DD`                      |
| `endDate`         | `string`  | 是   | 不早于 `startDate`                |
| `startTime`       | `string`  | 是   | `HH:mm`，全天时忽略               |
| `endTime`         | `string`  | 是   | `HH:mm`，同日时须晚于 `startTime` |
| `allDay`          | `boolean` | 是   | 是否全天                          |
| `reminderMinutes` | `number`  | 是   | 见「提醒时间」                    |
| `location`        | `string`  | 是   | ≤500 字符                         |
| `notes`           | `string`  | 是   | ≤5000 字符                        |

### TodoInput

| 字段              | 类型      | 必填 | 说明                    |
|-------------------|-----------|------|-------------------------|
| `id`              | `string`  | 否   | UUID；省略时新建        |
| `title`           | `string`  | 是   | 1–200 字符              |
| `notes`           | `string`  | 是   | ≤5000 字符              |
| `dueDate`         | `string`  | 是   | `YYYY-MM-DD`，可为 `""` |
| `dueTime`         | `string`  | 是   | `HH:mm`                 |
| `reminderMinutes` | `number`  | 是   | 见「提醒时间」          |
| `completed`       | `boolean` | 是   | 是否完成                |

### MemoryInput

| 字段         | 类型                              | 必填 | 说明                      |
|--------------|-----------------------------------|------|---------------------------|
| `kind`       | `"fact" / "preference" / "event"` | 是   | 记忆类型                  |
| `text`       | `string`                          | 是   | 1–600 字符                |
| `evidence`   | `string`                          | 是   | 1–1000 字符               |
| `confidence` | `number`                          | 是   | 0–1                       |
| `pinned`     | `boolean`                         | 是   | 是否置顶                  |
| `expiresAt`  | `string / null`                   | 是   | ISO 时间，`null` 为不过期 |
| `status`     | `"active" / "archived"`           | 是   | 记忆状态                  |

### MessagePreferences

| 字段             | 类型                                           | 必填 | 说明                        |
|------------------|------------------------------------------------|------|-----------------------------|
| `identity`       | `"student" / "staff" / ""`                     | 是   | 身份                        |
| `gender`         | `"male" / "female" / "other" / ""`             | 是   | 性别                        |
| `department`     | `string`                                       | 是   | 院系名，取自预设列表或 `""` |
| `educationLevel` | `"undergraduate" / "master" / "doctoral" / ""` | 是   | 学历阶段                    |
| `grade`          | `number / null`                                | 是   | 1900–2100                   |
| `major`          | `string`                                       | 是   | ≤100 字符                   |
| `campus`         | `string`                                       | 是   | 校区名或 `""`               |

### MailAccountInput

| 字段       | 类型                   | 必填 | 说明                            |
|------------|------------------------|------|---------------------------------|
| `id`       | `string`               | 否   | 16 位账号 ID；更新时必填        |
| `label`    | `string`               | 是   | ≤80 字符                        |
| `address`  | `string`               | 是   | 邮箱地址                        |
| `username` | `string`               | 是   | 登录账号，`""` 时使用 `address` |
| `host`     | `string`               | 是   | IMAP 域名                       |
| `port`     | `number`               | 是   | 1–65535                         |
| `security` | `"tls" / "starttls"`   | 是   | 加密方式                        |
| `password` | `string`               | 是   | 密码或授权码                    |
| `enabled`  | `boolean`              | 是   | 是否启用收信                    |
| `smtp`     | `MailSmtpInput / null` | 是   | 发信设置，不需要发信填 `null`   |

### MailSmtpInput

| 字段                 | 类型                 | 必填 | 说明                          |
|----------------------|----------------------|------|-------------------------------|
| `username`           | `string`             | 是   | 登录账号，`""` 时使用发件地址 |
| `host`               | `string`             | 是   | SMTP 域名                     |
| `port`               | `number`             | 是   | 1–65535                       |
| `security`           | `"tls" / "starttls"` | 是   | 加密方式                      |
| `password`           | `string`             | 是   | 密码或授权码                  |
| `useImapCredentials` | `boolean`            | 是   | 复用收信账号密码              |

### MailQuery

| 字段         | 类型                                                                             | 必填 | 说明         |
|--------------|----------------------------------------------------------------------------------|------|--------------|
| `accountIds` | `string[]`                                                                       | 否   | 账号 ID 列表 |
| `scope`      | `"inbox" / "sent" / "drafts" / "trash" / "junk" / "archive" / "all" / "starred"` | 否   | 文件夹角色   |
| `folder`     | `string`                                                                         | 否   | 文件夹路径   |
| `query`      | `string`                                                                         | 否   | 搜索关键词   |
| `unreadOnly` | `boolean`                                                                        | 否   | 只看未读     |
| `limit`      | `number`                                                                         | 否   | 返回条数     |
| `cursor`     | `string`                                                                         | 否   | 翻页游标     |

### MailDraft

| 字段            | 类型           | 必填 | 说明                            |
|-----------------|----------------|------|---------------------------------|
| `id`            | `string`       | 是   | 16–64 位草稿 ID                 |
| `accountId`     | `string`       | 是   | 16 位账号 ID                    |
| `to`            | `string`       | 是   | 收件人，逗号或分号分隔，≤100 个 |
| `cc`            | `string`       | 是   | 抄送，逗号或分号分隔，≤100 个   |
| `bcc`           | `string`       | 是   | 密送，逗号或分号分隔，≤100 个   |
| `subject`       | `string`       | 是   | ≤998 字符                       |
| `body`          | `string`       | 是   | ≤1000000 字符                   |
| `attachments`   | `MailUpload[]` | 是   | ≤20 个，总大小 ≤20 MB           |
| `inReplyTo`     | `string`       | 否   | 被回复邮件的 Message-ID         |
| `references`    | `string[]`     | 否   | 会话引用，≤100 个               |
| `sendRequestId` | `string`       | 否   | 16–64 位发送请求 ID             |
| `sendState`     | `"unknown"`    | 否   | 与 `sendRequestId` 同时出现     |

### MailUpload

| 字段   | 类型     | 必填 | 说明              |
|--------|----------|------|-------------------|
| `name` | `string` | 是   | 文件名，≤255 字符 |
| `type` | `string` | 是   | MIME 类型         |
| `data` | `string` | 是   | Base64 内容       |

### LlmSettingsInput

| 字段                    | 类型                     | 必填 | 说明                                 |
|-------------------------|--------------------------|------|--------------------------------------|
| `baseUrl`               | `string`                 | 是   | 接口基础地址                         |
| `model`                 | `string`                 | 是   | 模型名称                             |
| `apiKey`                | `string`                 | 是   | 空字符串时沿用已保存的密钥           |
| `clearApiKey`           | `boolean`                | 是   | 清除已保存的密钥                     |
| `summaryPrompt`         | `string`                 | 是   | ≤8000 字符                           |
| `chatPrompt`            | `string`                 | 是   | ≤8000 字符                           |
| `dailyExtractPrompt`    | `string`                 | 是   | 日报提取提示词，1–8000 字符          |
| `dailyGenerationPrompt` | `string`                 | 是   | 日报生成提示词，1–8000 字符          |
| `dailyInstructions`     | `string`                 | 是   | 日报生成要求，最多 2000 字符，可为空 |
| `connectionTestPrompt`  | `string`                 | 是   | ≤8000 字符                           |
| `toolDescriptions`      | `Record<string, string>` | 是   | 各工具提示词，≤2000 字符             |
| `responseLimitMiB`      | `number`                 | 否   | 1–128，默认 64                       |

### ResearchSettingsInput

| 字段                    | 类型                   | 必填 | 说明                       |
|-------------------------|------------------------|------|----------------------------|
| `searchDepth`           | `"basic" / "advanced"` | 是   | 搜索深度                   |
| `searchMaxResults`      | `number`               | 是   | 1–10                       |
| `searchMaxSnippetChars` | `number`               | 是   | 100–10000                  |
| `searchTimeoutSeconds`  | `number`               | 是   | 5–120                      |
| `httpTimeoutSeconds`    | `number`               | 是   | 5–120                      |
| `campusMaxContentChars` | `number`               | 是   | 100–12000                  |
| `researchMaxToolCalls`  | `number`               | 是   | 1–30                       |
| `maxCampusPages`        | `number`               | 是   | 1–20                       |
| `requestBudgetSeconds`  | `number`               | 是   | 30–600                     |
| `reviewEnabled`         | `boolean`              | 是   | 答案核对开关               |
| `searchApiKey`          | `string`               | 是   | 空字符串时沿用已保存的密钥 |
| `clearSearchApiKey`     | `boolean`              | 是   | 清除已保存的密钥           |

### NoticeRef

| 字段       | 类型     | 必填 | 说明        |
|------------|----------|------|-------------|
| `sourceId` | `string` | 是   | 消息来源 ID |
| `url`      | `string` | 是   | 通知链接    |

### SidebarItem

| 字段      | 类型                                                                                                         | 必填 | 说明                                               |
|-----------|--------------------------------------------------------------------------------------------------------------|------|----------------------------------------------------|
| `id`      | `"dashboard" / "daily" / "notices" / "chat" / "mail" / "calendar" / "todos"` 或 `plugin.<插件 ID>/<页面 ID>` | 是   | 侧边栏项；插件页需当前已安装并启用，未知项会被拒绝 |
| `enabled` | `boolean`                                                                                                    | 是   | 是否显示                                           |

### 提醒时间

| 值      | 含义      |
|---------|-----------|
| `-1`    | 不提醒    |
| `0`     | 准时      |
| `5`     | 5 分钟前  |
| `10`    | 10 分钟前 |
| `15`    | 15 分钟前 |
| `30`    | 30 分钟前 |
| `60`    | 1 小时前  |
| `120`   | 2 小时前  |
| `1440`  | 1 天前    |
| `2880`  | 2 天前    |
| `10080` | 1 周前    |
