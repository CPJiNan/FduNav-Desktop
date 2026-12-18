# AGENTS.md

使用中文沟通。本规范优先于现有实现。未经明确授权，不得提交、推送、创建 PR 或发布版本。

## 开发

- 遵循[开发约定](docs/development.md#2-开发约定)，环境与构建见[常用命令](docs/development.md#1-常用命令)。
- 修改前检查 `git status -sb`、`git diff` 和 `git diff --cached`，保留无关改动。
- 只做必要改动，沿用相邻风格，禁止添加代码注释。不为假设需求增加抽象、配置或兼容逻辑。
- 公共 API 按通用能力设计，优先复用现有接口。校园业务放在对应模块或适配器中。
- 业务接口返回 `Result<T>`，主进程校验来源和参数。变更时检查共享类型、preload、界面、[CLI](docs/cli.md) 和插件的兼容性。
- [业务处理器](src/main/business-handlers.ts)的 `register` 默认 `shared`（界面和 CLI），仅供界面使用时指定 `renderer`。
- 复用现有组件和[设计令牌](src/renderer/src/styles/tokens.css)，检查浅色和深色主题。
- 保持账号隔离和插件沙箱。日志、示例、提交和 PR 中的学号、邮箱须脱敏，禁止记录密码、Cookie 或密钥。

### 插件与宿主

- 开发外部插件时宿主只读。优先复用 [SDK](src/plugin-sdk/index.ts) 和宿主服务，插件专属逻辑和测试留在插件仓库。
- 扩展宿主 API 须说明现有限制与跨插件复用场景，并另获明确授权。禁止为单个插件增设专用接口或条件分支。
- 修改插件 API 须核对权限声明、宿主校验和 SDK，保留[服务覆盖能力](src/renderer/src/plugins/runtime.ts)。

### 前端设计规范

1. 必须严格使用项目设计令牌定义颜色、字号、间距、圆角、边框等样式值。禁止硬编码样式值，令牌缺失时须先补充令牌再使用。
2. 禁止使用提示（hint）。辅助信息必须通过信息层级、间距、组件状态表达。
3. 卡片必须使用透明背景，并设置与外部背景可明显区分的边框。
4. 禁止使用圆形背景容器承载图标。图标必须独立呈现，不得叠加圆形底色。

## 验证

- 文档改动核对链接、路径和命令。缺陷修复按原步骤验证。
- 开发时可用 `npm run typecheck` 快速检查。
- 代码变更在推送或提 PR 前须运行 `npm run build`（含类型检查）并实测相关功能。
- 优先用模拟数据和隔离环境，未经明确授权不得向真实服务写入数据。
- CLI 使用安装包自带的 `fdunav`。隔离调试时将 `FDUNAV_USER_DATA_DIR` 设为独立目录的绝对路径。
- 自动化测试须可重复运行，用断言验证行为并附运行命令。不得遗留临时脚本（如一次性 `.cjs` 文件）。
- 不得为消除告警而关闭检查、忽略类型错误、删除测试或削弱安全校验。
- 按[项目脚本](package.json)验证打包。合入 `main` 时自动构建 [Windows](.github/workflows/build-windows.yml) 和 [macOS](.github/workflows/build-macos.yml) 版本，创建 PR 不触发。
- 任务总结和 PR 正文须如实列出改动、验证结果、未验证项及原因。

## 分支管理

- 仅用 `main`，禁止新建分支或直推上游。PR 从个人 fork 的 `main` 发往 `CPJiNan/FduNav-Desktop:main`。
- 开发前用 `git remote -v` 核对远端，保留本地改动并同步上游 `main`。未配置 fork 远端时须说明并停止推送。
- 推送前执行 `git fetch <上游远端>`，用 `git log --oneline <上游远端>/main..main` 和 `git diff <上游远端>/main...main` 核对提交和改动。
- 获准后执行 `git push <fork远端> main`。改写历史或强制推送须单独授权。

## Commit

- 标题用 `type: 中文短句` 或 `type(scope): 中文短句`。描述以动词开头，写明对象和结果。
- 类型小写，常用 `feat`、`fix`、`refactor`、`docs`、`chore`、`build`、`test`。
- 每次提交一个逻辑改动，相关类型、实现和调用方一起提交。
- 用 `git diff --cached` 和 `git diff --cached --check` 检查暂存区，排除无关改动、调试数据和构建产物。

```text
fix: 修复课程地点显示问题
refactor(plugins): 统一插件目录类型并区分已校验记录
```

## Pull Request

- 每个 PR 聚焦一个目标，独立修复、重构和批量格式化另提 PR。
- 中文标题优先沿用 Commit 格式。正文说明背景和影响，有相关 Issue 时附链接。修复缺陷附复现步骤，界面改动建议附图，截图须脱敏。
- 接口变更说明兼容性影响，新增兼容逻辑写明对象和原因，破坏性变更提供升级方式。
- 插件上架或目录更新只改 [plugins.json](plugins.json) 的目标条目和 `updatedAt`，宿主 API 变更另提 PR。
- 上架遵循[发布流程](docs/development.md#3-发布插件)和 [Issue 模板](.github/ISSUE_TEMPLATE/plugin_publish.yml)，PR 附插件 ID、仓库及 Release 链接、安装验证结果。
- PR 开放期间，fork 的 `main` 仅追加相关提交。跟进审查意见和 Codacy 新增告警。
