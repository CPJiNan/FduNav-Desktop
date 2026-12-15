# FduNav 开发文档

## 1. 常用命令

### 1.1 安装环境

```bash
npm install
npx install-electron
```

### 1.2 启动应用

```bash
npm run dev
```

### 1.3 构建安装包

```bash
npm run build:win
```

## 2. 开发约定

### 2.1 命名规范

- React 组件、类、类型使用 `PascalCase`；函数、变量、属性使用 `camelCase`。
- 非 React 组件文件名使用 `kebab-case`; React 组件文件名使用 `PascalCase`。
- IPC 通道使用 `domain:action`。
- 数据库字段使用 `snake_case`，代码中的对象属性使用 `camelCase`，查询时通过 `AS` 转换。

### 2.2 分层职责

- `src/main`：Electron 主进程，负责数据库、网络、认证、文件、系统能力和 IPC。
- `src/preload`：Electron 预加载脚本，负责暴露基于 `contextBridge` 的安全桥接 API。
- `src/renderer`：React 渲染进程，负责界面和交互。
- `src/shared`：跨进程共享模块，负责提供类型、常量、纯函数和校验逻辑。

### 2.3 新增功能标准路径

1. 在 `src/shared` 定义类型和校验函数。
2. 在 `src/main` 实现业务逻辑和 IPC。
3. 在 `src/preload` 暴露最小 API。
4. 在 `src/renderer` 使用 API。

### 2.4 插件网络策略

宿主在校验插件授权后，按目标来源选择地址策略。普通请求每次重定向都重新校验来源并选择策略。主进程的 `resolveTarget(url, signal, policy)` 返回一个已校验的 IPv4 地址，连接时固定使用该地址。取消会中止等待，解析失败或地址不符合策略时拒绝请求。文件适配器可指定优先使用公网地址，并提供受信任的 Fake-IP 参考主机。参考主机与目标均解析到 Fake-IP 网段只是一项环境判断，不能证明代理正在运行。

带 UIS 身份的窗口只向已授权的校内站点开放导航和采集，额外的认证跳转站点不自动获得采集权限。跨站静态资源需要同时满足插件清单、窗口来源列表和宿主 `network/trusted-origins.ts` 中的页面与资源匹配规则。只接受规则指定类型的 GET 请求，资源来源不加入导航、凭据注入或采集列表。脚本会在页面上下文执行，新增脚本来源前需审核其可信性。

接入另一校内页面的 CDN 时，在宿主登记页面、资源来源、资源类型和地址策略，插件在原有清单及窗口参数中声明来源即可。插件不能直接指定地址策略或参考主机。

## 3. 发布插件

1. 在 GitHub 仓库根目录放置 `plugin.json`，其中 `id` 与插件信息一致。
2. 将 `plugin.json`、入口 HTML 和静态资源打包为 `package.zip`。
3. 创建 GitHub Release，上传资产 `package.zip` 并发布为最新正式版。
4. 在 `plugins.json` 添加插件信息，并更新 `updatedAt`：

```json
{
  "id": "com.example.plugin",
  "name": "插件名称",
  "description": "插件简介",
  "repo": "https://github.com/owner/repo"
}
```

5. 修改 `plugins.json` 并提交 Pull Request。

## 市场插件更新

插件管理页的「检查更新」会查询已关联市场仓库的 GitHub 最新正式 Release。发布时请上传名为 `package.zip` 的资源，并使用与包内 `plugin.json` 的 `version` 一致的标签，例如 `v1.2.0` 对应 `1.2.0`。比较时允许一个小写 v 前缀，支持三段数字、预发布标识和构建元数据。无法比较的版本不提供更新。更新说明取自 Release 正文，按纯文本显示。

安装来源独立于 README 保存。旧安装、文件夹、URL 或本地压缩包安装若没有市场来源，或来源与当前市场不符，检查时会跳过。确认无需保留本地开发包后，可从市场重新安装以建立关联。

以下接口仅供宿主管理界面使用，不属于插件 SDK。现有安装接口只下载最新包，无法检查版本或绑定用户确认的目标。

- `plugins:check-updates` 接受布尔值，返回 `Result<PluginUpdateInfo[]>`。每个仓库独立报告失败。检查最多并发两项，单次 GitHub 查询超时 10 秒。进程内缓存成功结果 6 小时、无包结果 1 小时、错误 5 分钟。手动刷新有 60 秒冷却。检查不占用安装队列。
- `plugins:update` 接受 `{id, version}`，返回 `Result<PluginState>`。主进程核对来源和检测结果后下载指定标签，复用安装互斥、进度和 `plugins:cancel-install`。保存前再次验证插件 ID、来源、当前版本及包内版本。失败时显示错误。成功后会终止该插件正在执行的任务，授权声明变化时需重新启用。

单插件和批量操作可复用相同的检查结果和指定版本安装流程。更换版本信息提供方时，保持渲染层接口不变。
