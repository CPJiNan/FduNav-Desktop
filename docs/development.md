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

## 4. 通用插件桌面组件

插件在清单中声明 `widgets` 权限及一个或多个桌面组件：

```json
{
  "permissions": ["widgets"],
  "widgets": [
    {"id": "clock", "title": "时钟", "entry": "clock.html", "width": 360, "height": 240, "transparent": true}
  ]
}
```

组件通过 `connectPlugin()` 获得 SDK，运行界面为 `widget.<id>`。使用原有 iframe 隔离与权限检查。

| SDK | 行为 |
| --- | --- |
| widgets.open(id) / show(id) | 创建或显示组件 |
| widgets.hide(id) / close(id) | 隐藏或销毁组件 |
| widgets.getState(id) / list() | 获取状态或本插件组件列表 |
| widgets.setLocked(id, locked) | 锁定或请求用户确认解锁 |
| widgets.setBounds(id, bounds) | 调整坐标、尺寸并限制在显示器工作区 |
| widgets.setDragRegions(regions) | 设置当前组件拖动区域 |
| widgets.setAlwaysOnTop(id, enabled) | 设置置顶 |
| widgets.onChanged(callback) | 订阅本插件组件状态 |

宿主保存组件显示状态、位置、锁定与置顶设置，重新启动时恢复可见组件。锁定时禁止组件发起修改，鼠标穿透；通过托盘或用户确认解锁。禁用或卸载插件时销毁窗口。透明组件使用独立窗口，不嵌入 Windows Explorer；部分平台对透明窗口的尺寸调整有限制。

## 5. 通用模型生成

声明 `llmGenerate` 权限即可调用 `client.llm.status()`、`complete({requestId,messages})`、`stream({requestId,messages}, onDelta)` 和 `cancel(requestId)`。
messages 仅支持 system/user 角色；模型连接和凭据由宿主提供，不暴露 API Key，不执行工具调用。

## 6. 桌面日历示例插件

```bash
npm run package:desktop-calendar
```

在插件管理中从目录安装 `examples/desktop-calendar/dist`，或从压缩包安装 `examples/desktop-calendar/package.zip`，确认权限后启用。
从插件管理的组件按钮、侧栏“桌面日历”插件页或系统托盘显示组件。待办拖拽、AI 日程整理、颜色及透明度等业务逻辑由插件实现；待办和日程仍使用宿主原有服务，AI 批量添加使用 `calendar.saveMany`。
