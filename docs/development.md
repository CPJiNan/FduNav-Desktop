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

### 2.4 复用插件交互会话

API 1 插件可在 `browser` 权限之外声明 `browser-session`。通过 `browser.open({url, allowedOrigins})`
打开独立窗口后，用户可在窗口内登录。使用返回的 `sessionId` 可执行以下操作。

- `browser.waitForReturn(sessionId, url)` 可选。传入不含查询参数和片段的 HTTPS 地址，等待主框架以
  2xx 响应到达指定源和路径。已到达时立即处理，实际导航中的查询参数和片段不参与匹配，插件不接收导航地址。
  匹配后宿主销毁登录窗口，只保留临时网络会话，不会恢复或聚焦用户已经最小化的主窗口。
  若已设置响应采集规则或调用过采集，宿主会保留采集器并将原窗口隐藏在空白页。
  插件仍需通过服务数据确认登录状态。
  同一窗口只能有一个等待请求，等待时不能由插件重新指定地址。4 分钟未返回会自动关闭窗口。
  可调用 `browser.close(sessionId)` 取消等待。收起后连续 2 小时未读取网页会关闭会话。
- `browser.open({sessionId, url})` 在原会话中打开资源。已有窗口时复用，否则按需新建，并取消空闲计时。
  不能改变授权站点或重新配置采集规则。
- `net.fetch({sessionId, url, requestId})` 另需 `net` 权限，只支持无请求体、无自定义请求头的 GET 文本查询。
  响应上限为 8 MiB。重定向返回状态和经校验的绝对 `headers.location`，由插件核对业务路径后逐跳请求。
  请求超时和 `net.abort(requestId)` 与普通查询相同。

只允许访问清单与窗口共同授权的 HTTPS 站点，不能复用带 `auth` 的宿主身份窗口。会话限当前插件、
父窗口和账号状态，用户关闭交互窗口、变更账号或撤销授权会中止查询。Cookie 由临时浏览器会话管理，不向插件返回。
无需复用时沿用原有调用方式。旧宿主无法安装声明新权限的插件。

可在插件管理页核对[临时会话的权限说明](images/plugin-browser-session.png)。运行
`node --test tests/plugin-browser-session.test.mjs` 可检查目标站点、宿主身份和只读请求限制。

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
6. 使用[插件发布](https://github.com/CPJiNan/FduNav-Desktop/issues/new?template=plugin_publish.yml)模板提交 Issue 并等待审核。
