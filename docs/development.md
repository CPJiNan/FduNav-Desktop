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

## 4. 桌面日历

在主界面的日历页点击“桌面日历”，或通过托盘菜单显示独立半透明窗口。桌面日历与当前登录账号的待办和日程共用数据库。

- 左侧添加、编辑及完成待办；拖拽未完成待办到日期上会更新该待办的截止日期，不创建重复日程。
- 右侧月历显示已有日程及带截止日期的待办。双击日期可新建日程，点击事项可编辑。
- AI 日程整理使用已配置的 LLM 从用户提供的文本生成日程草稿，确认后批量保存。
- 锁定时窗口只读并允许鼠标穿透；从 FduNav 托盘菜单或主界面日历页解锁。应用重启会恢复显示、锁定和窗口位置。

透明窗口采用 Electron 的独立无边框窗口，而非 Windows Explorer 原生桌面层嵌入；不置顶且不占用任务栏。为保持窗口透明性，采用固定尺寸并支持解锁后移动。
