# fdunav CLI

## 用法

| 形式                                 | 说明                                                           |
|--------------------------------------|----------------------------------------------------------------|
| `fdunav <模块> <操作>`               | 无参数调用                                                     |
| `fdunav help <模块> <操作>`          | 查看指定命令的帮助                                             |
| `fdunav <模块> <操作> --help`        | 查看同一份命令帮助                                             |
| `fdunav --help <模块> <操作>`        | 查看同一份命令帮助                                             |
| `fdunav <模块> <操作> --json <JSON>` | 直接传入 JSON                                                  |
| `fdunav <模块> <操作> --file <路径>` | 从文件读取 JSON                                                |
| `fdunav <模块> <操作> --stdin`       | 从标准输入读取 JSON                                            |
| `fdunav commands`                    | 列出全部业务命令                                               |
| `fdunav --help`                      | 显示用法，也可用 `-h` 或 `help`                                |
| `fdunav --version`                   | 显示版本，也可用 `-v`                                          |
| 标量参数                             | 传 JSON 字面量：`--json '"文本"'`、`--json 123`、`--json true` |

帮助以纯文本输出，不启动桌面应用，也不执行目标命令。`-h` 与 `--help` 等效。
运行 `fdunav help todos save` 查看待办保存参数，运行 `fdunav help commands` 查看命令列表的用法。

| 输出                       | 退出码 |
|----------------------------|--------|
| `{"ok":true,"data":…}`     | 0      |
| `{"ok":false,"error":"…"}` | 1      |
| 参数或 JSON 格式错误       | 2      |

## account

| 命令             | 摘要                         | 参数                                   | 返回           |
|------------------|------------------------------|----------------------------------------|----------------|
| `account state`  | 读取当前账号的登录状态。     | —                                      | `AccountState` |
| `account login`  | 登录校园账号。               | `{username: string, password: string}` | `AccountState` |
| `account verify` | 验证当前校园账号的登录状态。 | —                                      | `AccountState` |
| `account logout` | 退出当前校园账号。           | —                                      | `AccountState` |

## app

| 命令                  | 摘要                         | 参数 | 返回                                    |
|-----------------------|------------------------------|------|-----------------------------------------|
| `app info`            | 查看应用版本和代码仓库地址。 | —    | `{version: string, repository: string}` |
| `app open-repository` | 在浏览器中打开项目仓库。     | —    | `null`                                  |
| `app quit`            | 退出 FduNav。                | —    | `null`                                  |

## calendar

| 命令                  | 摘要                                 | 参数                              | 返回                                                               |
|-----------------------|--------------------------------------|-----------------------------------|--------------------------------------------------------------------|
| `calendar list`       | 列出当前账号的日程。                 | —                                 | `CalendarEvent[]`                                                  |
| `calendar save`       | 新建或修改一条日程。                 | `CalendarEventInput`              | `CalendarEvent`                                                    |
| `calendar save-many`  | 批量保存日程，任一条失败时整批回滚。 | `CalendarEventInput[]`（1–32 条） | `CalendarEvent[]`                                                  |
| `calendar remove`     | 按日程 ID 删除日程。                 | `string`（日程 ID）               | `null`                                                             |
| `calendar sync-exams` | 从教务系统同步考试安排。             | —                                 | `{added: number, updated: number, removed: number, total: number}` |

## daily

| 命令              | 摘要                               | 参数                                                                                  | 返回                     |
|-------------------|------------------------------------|---------------------------------------------------------------------------------------|--------------------------|
| `daily settings`  | 查看日报来源设置。                 | —                                                                                     | `DailySettings`          |
| `daily configure` | 修改日报使用的来源。               | `{sources: string[], previousSources?: string[]}`（提供原选择时，仅更新已改动的来源） | `null`                   |
| `daily view`      | 查看实时日报或指定日期的历史日报。 | `string`（可选，`YYYY-MM-DD`，省略时读取实时视图）                                    | `DailyView`              |
| `daily generate`  | 刷新所选来源并生成今日日报。       | —                                                                                     | `null`（生成结束后返回） |
| `daily cancel`    | 取消当前账号正在生成的日报。       | —                                                                                     | `null`                   |
| `daily decide`    | 忽略待确认事项或恢复为待确认。     | `{ids: string[], state: "ignored" / "pending"}`                                       | `null`                   |
| `daily confirm`   | 将日报事项确认为日程或待办。       | `{ids: string[], kind: "event" / "todo", draft: CalendarEventInput / TodoInput}`      | `null`                   |

## campus-card

| 命令                       | 摘要                 | 参数                        | 返回                                   |
|----------------------------|----------------------|-----------------------------|----------------------------------------|
| `campus-card open-records` | 打开校园卡消费记录。 | —                           | `null`                                 |
| `campus-card balance`      | 查询校园卡余额。     | `boolean`（强制刷新，可选） | `{balance: string, updatedAt: string}` |

## chat

| 命令                  | 摘要                               | 参数                                                  | 返回                                       |
|-----------------------|------------------------------------|-------------------------------------------------------|--------------------------------------------|
| `chat get`            | 查看当前会话、消息和统计信息。     | —                                                     | `ChatState`                                |
| `chat create-session` | 创建会话或切换到已有的空会话。     | —                                                     | `ChatState`                                |
| `chat select-session` | 按会话 ID 切换当前会话。           | `string`（会话 ID）                                   | `ChatState`                                |
| `chat rename-session` | 修改会话标题。                     | `{id: string, title: string}`                         | `ChatState`                                |
| `chat delete-session` | 删除指定会话并保留账号用量统计。   | `string`（会话 ID）                                   | `ChatState`                                |
| `chat send`           | 向当前会话发送消息。               | `{text: string, sourceMode: "auto" / "web" / "all"}`  | `ChatState`（回复在后台继续）              |
| `chat retry`          | 编辑并重发最近一条失败的消息。     | `{turnId: string, text: string}`                      | `ChatState`                                |
| `chat cancel`         | 停止当前会话的回复。               | —                                                     | `null`                                     |
| `chat clear`          | 清空当前会话并保留账号用量统计。   | —                                                     | `ChatState`                                |
| `chat decide-summary` | 允许或拒绝生成通知摘要。           | `{turnId: string, requestId: string, allow: boolean}` | `ChatState`                                |
| `chat decide-action`  | 允许或拒绝执行聊天中提出的操作。   | `{turnId: string, requestId: string, allow: boolean}` | `ChatState`                                |
| `chat trace`          | 查看指定轮次的执行记录。           | `string`（turnId）                                    | `ChatTraceEvent[]`                         |
| `chat trace-event`    | 查看单个执行事件的详情。           | `{turnId: string, eventId: string}`                   | `ChatTraceEvent`                           |
| `chat session-trace`  | 列出当前会话各轮次的执行记录。     | —                                                     | `SessionTraceTurn[]`                       |
| `chat usage`          | 查看当前账号今日和本月的模型用量。 | —                                                     | `{today: UsageTotals, month: UsageTotals}` |
| `chat undo`           | 撤销指定的聊天操作。               | `{turnId: string, requestId: string}`                 | `ChatState`                                |
| `chat open-source`    | 打开聊天中的来源链接。             | `string`（URL）                                       | `null`                                     |

## library

| 命令               | 摘要                     | 参数                        | 返回                                                                             |
|--------------------|--------------------------|-----------------------------|----------------------------------------------------------------------------------|
| `library crowding` | 查询各图书馆的在馆人数。 | `boolean`（强制刷新，可选） | `{items: {id: string, name: string, count: number / null}[], updatedAt: string}` |

## llm

| 命令              | 摘要                         | 参数               | 返回                  |
|-------------------|------------------------------|--------------------|-----------------------|
| `llm get`         | 读取语言模型设置。           | —                  | `LlmSettings`         |
| `llm save`        | 保存语言模型设置。           | `LlmSettingsInput` | `LlmSettings`         |
| `llm set-enabled` | 启用或停用语言模型。         | `boolean`          | `LlmSettings`         |
| `llm test`        | 测试模型连接并测量响应时间。 | `LlmSettingsInput` | `{elapsedMs: number}` |
| `llm models`      | 列出指定接口提供的模型。     | `LlmSettingsInput` | `string[]`            |

## mail

| 命令                       | 摘要                           | 参数                                                              | 返回                                                                                       |
|----------------------------|--------------------------------|-------------------------------------------------------------------|--------------------------------------------------------------------------------------------|
| `mail accounts`            | 列出已配置的邮箱账号。         | —                                                                 | `MailAccount[]`                                                                            |
| `mail save-account`        | 新增或更新邮箱账号。           | `MailAccountInput`                                                | `MailAccount`                                                                              |
| `mail test-account`        | 测试邮箱连接。                 | `MailAccountInput`                                                | `{smtp: boolean}`                                                                          |
| `mail cancel-setup`        | 取消正在进行的邮箱配置。       | —                                                                 | `null`                                                                                     |
| `mail set-agent-access`    | 设置是否允许模型读取指定邮箱。 | `{id: string, enabled: boolean}`                                  | `MailAccount`                                                                              |
| `mail remove-account`      | 移除指定邮箱账号。             | `string`（账号 ID）                                               | `null`                                                                                     |
| `mail folders`             | 列出邮箱文件夹。               | `string[]`（账号 ID，可选）                                       | `{folders: MailFolder[], errors: {accountId: string, address: string, message: string}[]}` |
| `mail messages`            | 按条件分页查询邮件。           | `MailQuery`（可选）                                               | `MailPage`                                                                                 |
| `mail overview`            | 读取邮箱概览。                 | `boolean`（强制刷新，可选）                                       | `MailOverview`                                                                             |
| `mail message`             | 读取邮件内容，可同时标为已读。 | `{id: string, markRead?: boolean}`                                | `MailMessage`                                                                              |
| `mail set-flags`           | 修改邮件的已读或星标状态。     | `{id: string, read?: boolean, starred?: boolean}`                 | `null`                                                                                     |
| `mail trash`               | 将邮件移入垃圾箱。             | `string`（邮件 ID）                                               | `null`                                                                                     |
| `mail download-attachment` | 将邮件附件保存到指定路径。     | `{id: string, part: string, path: string}`（`path` 须为绝对路径） | `{saved: boolean, path?: string}`                                                          |
| `mail read-attachment`     | 读取邮件附件的内容和文件信息。 | `{id: string, part: string, forForward?: boolean}`                | `{data: string, name: string, type: string}`                                               |
| `mail drafts`              | 列出邮件草稿。                 | —                                                                 | `MailDraftSummary[]`                                                                       |
| `mail draft`               | 按 ID 读取草稿。               | `string`（草稿 ID）                                               | `MailDraft`                                                                                |
| `mail save-draft`          | 保存邮件草稿。                 | `MailDraft`                                                       | `MailDraftSummary`                                                                         |
| `mail release-draft`       | 解除草稿的发送状态锁定。       | `string`（草稿 ID）                                               | `MailDraft`                                                                                |
| `mail delete-draft`        | 删除邮件草稿。                 | `string`（草稿 ID）                                               | `null`                                                                                     |
| `mail send`                | 发送邮件并返回发送状态。       | `{draft: MailDraft, requestId: string}`                           | `{status: "sent" / "unknown", message: string, messageId: string / null}`                  |
| `mail open-link`           | 在浏览器中打开邮件链接。       | `string`（HTTP/HTTPS 链接）                                       | `null`                                                                                     |

## memory

| 命令                 | 摘要                                 | 参数                               | 返回             |
|----------------------|--------------------------------------|------------------------------------|------------------|
| `memory get`         | 查看记忆列表和启用状态。             | —                                  | `MemoryState`    |
| `memory set-enabled` | 启用或停用记忆。                     | `boolean`                          | `MemoryState`    |
| `memory save`        | 修改已有记忆。                       | `MemoryInput & {id: string}`       | `MemoryState`    |
| `memory remove`      | 删除指定记忆。                       | `string`（记忆 ID）                | `MemoryState`    |
| `memory export`      | 将当前账号的记忆导出为 JSON 字符串。 | —                                  | `string`（JSON） |
| `memory import`      | 向当前账号导入记忆。                 | `{json: string, username: string}` | `MemoryState`    |

## notices

| 命令                          | 摘要                           | 参数                                                    | 返回                                         |
|-------------------------------|--------------------------------|---------------------------------------------------------|----------------------------------------------|
| `notices unread-state`        | 检查当前账号是否有未读通知。   | —                                                       | `{username: string / null, unread: boolean}` |
| `notices summary-queue`       | 列出通知摘要任务。             | —                                                       | `SummaryTask[]`                              |
| `notices enqueue-summaries`   | 将选中的通知加入摘要队列。     | `NoticeRef[]`（1–200 条）                               | `null`                                       |
| `notices cancel-summaries`    | 取消指定的摘要任务。           | `string[]`（任务 ID）                                   | `null`                                       |
| `notices clear-summary-queue` | 从队列中清除已完成的摘要任务。 | —                                                       | `null`                                       |
| `notices remove-summaries`    | 取消并移除指定的摘要任务。     | `string[]`（任务 ID）                                   | `null`                                       |
| `notices get`                 | 读取一条通知的基本信息。       | `NoticeRef`                                             | `Notice`                                     |
| `notices set-relevance`       | 设置通知与自己的相关程度。     | `NoticeRef & {relevance: "related" / "maybe" / "none"}` | `"related" / "maybe" / null`                 |
| `notices mark-read`           | 将一条通知标为已读。           | `NoticeRef`                                             | `null`                                       |
| `notices mark-many-read`      | 批量将通知标为已读。           | `NoticeRef[]`                                           | `null`                                       |
| `notices list`                | 列出通知和来源状态。           | `boolean`（强制刷新，可选）                             | `NoticeList`                                 |
| `notices detail`              | 读取通知正文及附件信息。       | `NoticeRef`                                             | `NoticeDetail`                               |
| `notices summary`             | 获取或重新生成通知摘要。       | `NoticeRef & {force?: boolean}`                         | `NoticeSummary`                              |
| `notices image`               | 读取通知中的图片。             | `NoticeRef & {imageUrl: string}`                        | `string`（data URL）                         |
| `notices open-source`         | 打开通知原文。                 | `NoticeRef`                                             | `null`                                       |
| `notices open-attachment`     | 打开指定通知的附件。           | `NoticeRef & {urlToOpen: string}`                       | `null`                                       |

## plugins

| 命令                         | 摘要                         | 参数                                                                                          | 返回                             |
|------------------------------|------------------------------|-----------------------------------------------------------------------------------------------|----------------------------------|
| `plugins get`                | 查看本机插件及其启用状态。   | —                                                                                             | `PluginState`                    |
| `plugins reload`             | 重新扫描本机插件并加载配置。 | —                                                                                             | `PluginState`                    |
| `plugins market`             | 读取插件市场列表。           | `boolean`（强制刷新，可选）                                                                   | `MarketState`                    |
| `plugins stars`              | 查询 GitHub 仓库的星标数。   | `string`（GitHub 仓库 URL）                                                                   | `number / null`                  |
| `plugins install-market`     | 从插件市场安装指定插件。     | `{id: string}`                                                                                | `PluginState`                    |
| `plugins cancel-install`     | 取消当前插件安装。           | —                                                                                             | `null`                           |
| `plugins has-readme`         | 检查插件是否有本地说明文档。 | `string`（插件 ID）                                                                           | `boolean`                        |
| `plugins readme`             | 读取插件的本地说明文档。     | `{id: string}`                                                                                | `{name, markdown, repo?} / null` |
| `plugins open-link`          | 在浏览器中打开插件链接。     | `string`（HTTP 或 HTTPS 链接）                                                                | `null`                           |
| `plugins widgets`            | 列出或管理插件的桌面组件。   | `{pluginId?: string, action: string, input?: object}`（列出全部组件时传 `{"action":"list"}`） | 取决于操作                       |
| `plugins tasks.start`        | 启动插件声明的任务。         | `{pluginId, type, input?}`                                                                    | `{taskId: string}`               |
| `plugins tasks.list`         | 列出指定插件的任务。         | `string`（插件 ID）                                                                           | `TaskSnapshot[]`                 |
| `plugins tasks.get`          | 查看插件任务的状态。         | `{pluginId, taskId}`                                                                          | `TaskSnapshot / null`            |
| `plugins tasks.cancel`       | 请求取消指定的插件任务。     | `{pluginId, taskId}`                                                                          | `{requested: boolean}`           |
| `plugins tasks.take`         | 领取插件的下一项待执行任务。 | `string`（插件 ID）                                                                           | `{taskId, type, input?} / null`  |
| `plugins tasks.progress`     | 上报插件任务进度。           | `{pluginId, taskId, progress: {step, total, label?, nextAt?}}`                                | `null`                           |
| `plugins tasks.finish`       | 提交插件任务结果或错误信息。 | `{pluginId, taskId, result?, error?}`                                                         | `null`                           |
| `plugins install-directory`  | 从本地目录安装插件。         | `string`（绝对路径）                                                                          | `PluginState`                    |
| `plugins install-archive`    | 从本地压缩包安装插件。       | `string`（绝对路径）                                                                          | `PluginState`                    |
| `plugins install-url`        | 从指定地址下载安装插件。     | `string`（URL）                                                                               | `PluginState`                    |
| `plugins set-enabled`        | 启用或停用指定插件。         | `{id: string, enabled: boolean}`                                                              | `PluginState`                    |
| `plugins select-application` | 选择整窗插件或恢复默认界面。 | `string / null`                                                                               | `PluginState`                    |
| `plugins remove`             | 卸载指定插件。               | `string`（插件 ID）                                                                           | `PluginState`                    |
| `plugins open-manager`       | 打开插件管理或插件市场。     | `{tab?: "local" / "market", reload?: boolean, host?: boolean}`（可选）                        | `null`                           |
| `plugins enter-safe-mode`    | 进入插件安全模式。           | —                                                                                             | `null`                           |
| `plugins exit-safe-mode`     | 退出插件安全模式。           | —                                                                                             | `PluginState`                    |
| `plugins storage-get`        | 读取插件存储中的一个值。     | `{id: string, key: string}`                                                                   | JSON 值，键不存在时为 `null`     |
| `plugins storage-set`        | 写入一个插件存储项。         | `{id: string, key: string, value: JSON}`                                                      | `null`                           |
| `plugins storage-delete`     | 删除一个插件存储项。         | `{id: string, key: string}`                                                                   | `null`                           |
| `plugins storage-clear`      | 清空指定插件的存储。         | `{id: string}`                                                                                | `null`                           |
| `plugins storage-keys`       | 列出指定插件的存储键。       | `{id: string}`                                                                                | `string[]`                       |

## preferences

| 命令                       | 摘要               | 参数                        | 返回                               |
|----------------------------|--------------------|-----------------------------|------------------------------------|
| `preferences get-theme`    | 读取界面主题偏好。 | —                           | `"light" / "dark" / "auto" / null` |
| `preferences set-theme`    | 设置界面主题。     | `"light" / "dark" / "auto"` | `Theme`                            |
| `preferences get-messages` | 读取消息偏好。     | —                           | `MessagePreferences`               |
| `preferences set-messages` | 保存消息偏好。     | `MessagePreferences`        | `MessagePreferences`               |

## research

| 命令                     | 摘要               | 参数                                | 返回               |
|--------------------------|--------------------|-------------------------------------|--------------------|
| `research get`           | 读取旦挞研究设置。 | —                                   | `ResearchSettings` |
| `research save`          | 保存旦挞研究设置。 | `ResearchSettingsInput`             | `ResearchSettings` |
| `research campus-login`  | 登录旦挞账号。     | `{email: string, password: string}` | `CampusState`      |
| `research campus-logout` | 退出旦挞账号。     | —                                   | `CampusState`      |

## settings

| 命令                                     | 摘要                                     | 参数                                  | 返回                   |
|------------------------------------------|------------------------------------------|---------------------------------------|------------------------|
| `settings get-general`                   | 查看通用设置。                           | —                                     | `GeneralSettings`      |
| `settings set-launch-at-login`           | 设置是否开机启动。                       | `boolean`                             | `GeneralSettings`      |
| `settings set-close-action`              | 设置关闭窗口时的行为。                   | `"tray" / "quit"`                     | `GeneralSettings`      |
| `settings set-sidebar`                   | 设置侧边栏项目的顺序和可见性。           | `SidebarItem[]`                       | `GeneralSettings`      |
| `settings get-notifications`             | 查看通知与提醒设置。                     | —                                     | `NotificationSettings` |
| `settings set-todo-default-reminder`     | 设置新待办的默认提醒时间。               | `number`（提醒时间）                  | `NotificationSettings` |
| `settings set-calendar-default-reminder` | 设置新日程的默认提醒时间。               | `number`（提醒时间）                  | `NotificationSettings` |
| `settings set-notice-reminder-mode`      | 设置哪些通知需要提醒。                   | `"related" / "maybe" / "all" / "off"` | `NotificationSettings` |
| `settings set-notice-refresh-interval`   | 设置通知自动刷新的分钟间隔，0 表示关闭。 | `0 / 15 / 30 / 60`                    | `NotificationSettings` |
| `settings set-notice-auto-summary`       | 设置是否自动生成通知摘要。               | `boolean`                             | `NotificationSettings` |

## sources

| 命令                  | 摘要                     | 参数                             | 返回              |
|-----------------------|--------------------------|----------------------------------|-------------------|
| `sources list`        | 列出通知来源。           | —                                | `MessageSource[]` |
| `sources reorder`     | 调整全部通知来源的顺序。 | `string[]`（全部来源 ID）        | `MessageSource[]` |
| `sources set-enabled` | 启用或停用指定通知来源。 | `{id: string, enabled: boolean}` | `MessageSource[]` |

## timetable

| 命令                       | 摘要                       | 参数                                               | 返回               |
|----------------------------|----------------------------|----------------------------------------------------|--------------------|
| `timetable cached`         | 读取本地缓存的课表。       | —                                                  | `Timetable / null` |
| `timetable get`            | 获取当前或指定学期的课表。 | `{refresh?: boolean, semesterId?: string}`（可选） | `Timetable`        |
| `timetable open-syllabus`  | 打开指定课程的教学大纲。   | `string`（课程 ID）                                | `null`             |
| `timetable open-replay`    | 打开指定课程的回放。       | `string`（课程 ID）                                | `null`             |
| `timetable set-start-date` | 设置课表第一周的起始日期。 | `string`（`YYYY-MM-DD`，第一周星期日）             | `Timetable`        |

## treehole

| 命令                         | 摘要                     | 参数                                                                          | 返回          |
|------------------------------|--------------------------|-------------------------------------------------------------------------------|---------------|
| `treehole posts`             | 按时间分页浏览树洞帖子。 | `string / null`（可选，分页时间，省略或传 `null` 读取首页）                   | 帖子列表      |
| `treehole search-candidates` | 搜索符合条件的树洞帖子。 | `{query: string, accurate: boolean, offset: number, endTime?: number / null}` | 搜索结果      |
| `treehole floors`            | 分页读取指定帖子的楼层。 | `{id: number, offset: number}`                                                | 楼层列表      |
| `treehole image`             | 读取树洞图片。           | `string`（HTTPS 图片地址）                                                    | 图片 data URL |

## todos

| 命令                   | 摘要                            | 参数                          | 返回                                               |
|------------------------|---------------------------------|-------------------------------|----------------------------------------------------|
| `todos list`           | 列出当前账号的待办事项。        | —                             | `Todo[]`                                           |
| `todos sync-elearning` | 将 eLearning 作业同步到待办。   | `boolean`（交互式登录，可选） | `{todos: Todo[], total: number, syncedAt: string}` |
| `todos open-elearning` | 打开待办对应的 eLearning 作业。 | `string`（待办 ID）           | `null`                                             |
| `todos save`           | 新建或修改一条待办。            | `TodoInput`                   | `Todo`                                             |
| `todos remove`         | 按 ID 删除待办。                | `string`（待办 ID）           | `null`                                             |

## weather

| 命令               | 摘要           | 参数                        | 返回              |
|--------------------|----------------|-----------------------------|-------------------|
| `weather forecast` | 获取天气预报。 | `boolean`（强制刷新，可选） | `WeatherForecast` |

## commands

| 命令       | 摘要                             | 参数 | 返回                           |
|------------|----------------------------------|------|--------------------------------|
| `commands` | 列出当前应用支持的全部业务命令。 | —    | `string[]`（空格分隔的命令名） |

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
| `id`              | `string`  | 否   | UUID，省略时新建                  |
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
| `id`              | `string`  | 否   | UUID，省略时新建        |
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
| `id`       | `string`               | 否   | 16 位账号 ID，更新时必填        |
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
| `id`      | `"dashboard" / "daily" / "notices" / "chat" / "mail" / "calendar" / "todos"` 或 `plugin.<插件 ID>/<页面 ID>` | 是   | 侧边栏项，插件页需当前已安装并启用，未知项会被拒绝 |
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
