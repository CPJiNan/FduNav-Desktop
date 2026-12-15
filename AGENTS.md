# FduNav-Desktop 宿主开发规范

本文件仅适用于 `FduNav-Desktop/` 内的宿主开发。独立插件仓库不适用本文件。任务涉及多个仓库时，仅对宿主部分执行以下要求。

## 开始工作前必读 · 两项强制要求

> **一、所有新增或修改的 API 必须高度抽象、可复用。** 适用范围包括宿主内部服务、IPC、Preload、宿主提供的 SDK 和事件契约。先查现有能力，再考虑组合、扩展，最后才考虑新增接口。
>
> **二、未经用户明确要求，禁止新增任何文档，禁止修改任何已有文档。** 宿主开发期间，此要求覆盖宿主仓库及工作区根目录，包括 README、开发指南、AGENTS.md、接口说明和变更日志。仅可在用户明确指定的范围内改动文档。

### 设计 API 时

- 先核对现有接口、调用方和授权边界。新增接口前，说明现有能力缺少什么，以及为什么无法通过组合解决。
- 公共层提供稳定能力。站点、协议和资源归属规则放在宿主可信配置或适配器中，业务编排留在调用方。禁止为单一业务增加专用公共方法，也禁止以任意 URL、任意方法名或透传凭据换取通用性。
- 按第 1.2 节用第二个合理场景验证复用性。说明哪些代码可直接复用、哪些只需配置或适配器，以及现有调用方是否需要改动。无需实现假想业务。
- 例如，接入另一个使用外部静态资源的校内页面时，应复用浏览器授权逻辑，只增加受信任的来源及资源类型配置。资源加载权限不得自动扩大导航、身份凭据或响应采集范围。

### 处理文档与提交时

- 阅读文档不代表获得修改授权。实现功能、修复问题、更新 API、运行构建或提交代码，都不自动授权修改文档。设计说明、测试结果和 PR 文案默认在对话中提供。
- 禁止顺带删除、重命名、格式化或自动生成文档。执行工具前检查输出路径，执行后对照任务开始时的工作区状态。发现工具误改时，仅撤销本轮引入的差异，保留用户原有改动。
- 不新增代码注释。所有测试通过后，清理本轮新增的临时测试代码，保留项目原有测试。

## 1. 适用范围与工程约定

本规范覆盖宿主的需求设计、编码、审查、测试与发布。Electron、React、数据库等专项规则适用于使用对应技术的模块。标为 **必须** 的要求用于验收，建议项结合具体场景选用。

宿主目录和构建方式见 [宿主开发文档](docs/development.md)。服务调用及授权以宿主仓库的 SDK、类型定义和主进程权限校验代码为准。

### 1.1 模块职责

| 模块 | 负责内容 | 审查重点 |
| --- | --- | --- |
| 宿主主进程 | 账号、持久化、系统资源、权限与服务适配 | 每次调用校验身份、授权、目标和输入 |
| Preload、IPC 与 SDK | 类型契约、参数转发、结果与错误传递 | 接口最小化，避免泄露凭据和底层系统对象 |
| 宿主界面 | 用户交互、状态展示和订阅 | 页面切换、重复挂载和错误恢复 |

### 1.2 API 抽象与复用要求（必须）

适用范围包括宿主内部服务、IPC、Preload、宿主提供的 SDK 和事件契约。

1. **按能力设计接口。** 公共契约表达稳定、职责单一、可组合的能力。避免将调用方名称、页面操作、特定站点字段或单个业务流程固化到公共方法及参数中。
2. **隔离变化。** 公共层统一处理授权、请求标识、错误、取消和资源清理。服务适配器负责协议差异、资源归属和回执校验。筛选、排序、展示与业务编排留在调用方。
3. **验证可复用性。** 用第二个合理场景检验设计，说明哪些代码可以直接复用、哪些只需增加配置或适配器。新增同类服务时，应能保持公共 SDK、IPC 和权限分发逻辑不变。无需为验证而实现假想业务。
4. **保留明确契约。** 输入、输出、错误和授权范围必须可检查。禁止用任意方法名、任意 URL 或未经校验的参数透传来代替抽象。不同风险的操作应能独立授权。
5. **控制抽象成本。** 只有在现有能力无法安全、清晰地组合出目标行为时，才新增公共能力。确需专用操作时，将其限制在对应业务边界内，并在 PR 中解释原因。

例如，作业提交和资料上传都可复用 `transfer.upload`。宿主统一处理文件选择与访问授权，适配器分别校验目标和上传结果。作业提交次数、截止时间等字段不进入通用上传契约。

#### 接口与数据一致性

- 新增功能前先核对现有 SDK。已有能力足够时，不扩展宿主接口。需要宿主新能力时，说明授权范围、参数、返回值、取消行为与错误处理，仅在用户明确要求时更新文档。
- 使用统一服务 API 时，由宿主登记操作和权限。认证、资源归属及写入校验在主进程执行。插件不得自行传入认证目标或读取宿主凭据。
- 共享数据应明确权威来源和稳定标识。宿主待办使用宿主记录判断本地删除状态，远端提交结果以服务回执为准。刷新、重启或切换账号后验证两者仍一致。
- 写入请求超时且结果未知时，先查询实际状态，再决定是否重试。可能消耗提交次数的操作不得自动重复执行。

### 1.3 界面与交互

- 复用所在项目的主题、排版和交互约定。验证窄窗口、长文本、键盘焦点及项目支持的主题。
- 区分加载、空数据、未登录、权限不足、用户取消和请求失败。失败提示应指出受影响的操作和可采取的下一步。
- 提交期间避免重复触发。确认界面应清楚显示目标和后果，同一操作避免重复确认。

### 1.4 宿主兼容性与发布

- 修改前核对宿主工作区与受影响的模块、调用方。发布前检查构建结果和实际差异，验证既有公共接口仍可正常使用。
- 涉及破坏性接口变更时，说明受影响的调用方、协议版本、升级顺序和宿主回退方案。
- 提交信息使用中文概括改动。PR 说明问题、原因、方案、影响范围、验证结果和未验证项。未经授权不得推送或发布。

## 2. 必须遵守的静态分析规则

### 2.1 不返回 `void` 表达式

对应规则：`@typescript-eslint/no-confusing-void-expression`。

带有副作用且不返回有意义数据的回调，必须使用带花括号的函数体。特别注意 `console.error`、React state setter、Electron 的窗口控制方法、事件发送、`AbortController.abort`、清理方法，以及返回 `void` 的自定义回调。

错误：

```typescript
contents.on('destroyed', () => cancelRequests(contents, window))
void restore().catch(error => console.error('恢复失败', error))
llm.subscribe(delta => connection.signal('llm-delta', delta))
const listener = (_event: IpcRendererEvent, state: WidgetState) => callback(state)
```

正确：

```typescript
contents.on('destroyed', () => {
    cancelRequests(contents, window)
})

void restore().catch((error: unknown) => {
    console.error('恢复失败', error)
})

llm.subscribe(delta => {
    connection.signal('llm-delta', delta)
})

const listener = (_event: IpcRendererEvent, state: WidgetState) => {
    callback(state)
}
```

React 事件处理同样遵循此规则。不要使用三元表达式执行两个 `void` 操作，也不要用 `return callback()` 返回副作用。

错误：

```tsx
<button onClick={() => confirmed ? onRemove() : setConfirmed(true)}>删除</button>
<button onClick={() => void openWidget(id)}>打开</button>
```

正确：

```tsx
<button onClick={() => {
    if (confirmed) onRemove()
    else setConfirmed(true)
}}>删除</button>

<button onClick={() => {
    void openWidget(id).catch((error: unknown) => {
        console.error('无法打开组件', error)
    })
}}>打开</button>
```

必须区分两类箭头函数：

- **副作用回调**：事件处理、日志、通知、清理、状态更新等，使用语句块，不隐式返回结果。
- **有返回值的函数**：转换、过滤、查询、确实需要返回 Promise 或清理函数的场景，可以继续使用表达式简写。例如 `items.map(item => item.id)`、`items.filter(item => item.enabled)` 和 `get: () => ipcRenderer.invoke('app:info')`。

不应机械地为所有箭头函数添加花括号；如果函数需要返回值，改成语句块时必须保留 `return`。

### 2.2 不添加恒真、恒假或无实际作用的条件

对应规则：`@typescript-eslint/no-unnecessary-condition`。

TypeScript 类型及控制流已经确定某个值非空或布尔值固定时，不应继续进行重复判断。但来自 IPC、数据库、JSON、网络及插件的外部数据必须保留真正的运行时校验。

错误：直接断言 JSON 是完整对象，再判空。

```typescript
const data = JSON.parse(raw) as WidgetPreferences
return data && validWidgetBounds(data.bounds) ? data : null
```

正确：把外部数据视为未知类型，按顺序校验形状和字段。

```typescript
const parsed: unknown = JSON.parse(raw)
if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null

if (!('bounds' in parsed) || !validWidgetBounds(parsed.bounds)) return null

return {
    visible: 'visible' in parsed && parsed.visible === true,
    locked: 'locked' in parsed && parsed.locked === true,
    alwaysOnTop: 'alwaysOnTop' in parsed && parsed.alwaysOnTop === true,
    bounds: parsed.bounds
}
```

这里先检查对象及字段是否存在，再使用类型守卫验证真实值，不依赖缩窄断言。对 `JSON.parse` 等可能抛异常的方法，应在调用边界捕获并处理非法输入。

对于明确非空的值，直接使用；对于可能缺失的值，使用精确的 `undefined`、`null` 判断。例如：

```typescript
function count(items: readonly WidgetState[]): number {
    return items.length
}

function findWidget(id: string): WidgetState | undefined {
    return widgets.find(widget => widget.id === id)
}

const widget = findWidget(id)
if (!widget) return
```

注意：空数组与空对象在 JavaScript 中仍为真。检查集合是否为空使用 `.length` 或 `.size`，不要使用 `if (items)` 代替。

### 2.3 只在值确实可能为空时使用 `?.` 和 `??`

对应规则：`@typescript-eslint/no-unnecessary-condition`。

错误：在初始化成功且 `plugins` 已被控制流确定的路径中仍然使用 `plugins?.widgets`。

```typescript
const plugins: PluginServices = createServices()
const state = await plugins?.calendar.list()
```

正确：

```typescript
const plugins: PluginServices = createServices()
const state = await plugins.calendar.list()
```

当窗口、用户登录状态、IPC 桥接或异步结果确实可能缺失时，应保留可选链或显式守卫。

```typescript
const bridge = window.pluginWidgets
if (!bridge) return
const context = await bridge.context()
```

必须遵守以下原则：

- 根据实际可空类型决定是否使用 `?.`，不要出于习惯给每一层属性加可选链。
- 需要默认值时使用 `??`，仅在空值时回退；不要用 `||` 错误覆盖合法的 `false`、`0` 或空字符串。
- 不通过非空断言 `!`、`as any` 或伪造类型来消除告警。
- 不因为静态分析提示冗余而直接删除异步操作后的真实状态校验。先确认生命周期不变量是否有效，再决定修复方式。

### 2.4 `unknown` 必须经过类型收窄后才能参与运算或构造标识符

对应规则：`@typescript-eslint/restrict-plus-operands`。

IPC、JSON 和外部接口的输入默认是 `unknown`。在拼接请求标识、会话标识、存储键及 URL 之前，必须先确认它的真实类型与格式。

错误：

```typescript
const key = pluginId + ':net:' + input
const browserKey = pluginId + ':browser:' + (action === 'browser.close' ? input : payload.sessionId)
```

正确：

```typescript
if (typeof input !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(input)) {
    throw new Error('请求标识无效')
}
const key = pluginId + ':net:' + input
```

对不同操作返回的联合输入，先提取候选值，再执行类型收窄：

```typescript
const capturedSessionId = input !== null && typeof input === 'object' && 'sessionId' in input
    ? input.sessionId : undefined
const sessionId = action === 'browser.close' ? input : capturedSessionId
if (typeof sessionId !== 'string' || !sessionId) {
    throw new Error('窗口标识无效')
}
const key = `${pluginId}:browser:${sessionId}`
```

禁止使用 `String(input)`、模板字符串插值、`input as string` 或 `as any` 来绕过对未知标识符的校验。`String` 只能用于明确需要显示或转换的已知数据，例如将已验证的数字格式化为文本。对 `+` 运算尽量保证两侧均为字符串或均为数字，不依赖隐式类型转换。

### 2.5 不直接传递可能失去 `this` 的方法

对应规则：`@typescript-eslint/unbound-method`。

本项目中 `PluginManagerAPI`、`PluginTasksAPI` 等接口使用方法签名。即使当前某个实现没有引用 `this`，也不应直接将方法提取为独立函数或映射到受限桥接对象中。

错误：

```typescript
widgetServices.plugins = {
    get: plugins.get,
    readme: plugins.readme
}

widgetServices.tasks = {
    start: tasks.start,
    cancel: tasks.cancel
}
```

正确：

```typescript
widgetServices.plugins = {
    get: startup => plugins.get(startup),
    readme: id => plugins.readme(id)
} satisfies Pick<PluginManagerAPI, 'get' | 'readme'>

widgetServices.tasks = {
    start: input => tasks.start(input),
    cancel: input => tasks.cancel(input)
} satisfies Pick<PluginTasksAPI, 'start' | 'cancel'>
```

使用箭头函数包装可以保留正确调用对象，同时明确暴露的最小接口。对于确实依赖实例作用域的函数，可以使用 `.bind(instance)`；对于自行定义、确定不会访问 `this` 的方法，也可以明确声明 `this: void`。不要为了减少代码行数直接解构实例方法，或将整个服务对象展开到插件上下文。

### 2.6 服务注册表、文件选择与集合推断

| 告警场景 | 开发要求 | 回归验证 |
| --- | --- | --- |
| 外部操作名索引普通对象，触发 Object Injection Sink | 服务操作表使用 `ReadonlyMap` 和 `.get()`，未注册的操作直接拒绝，命中后仍检查入口、身份和权限 | 验证合法操作，以及 `__proto__`、`constructor`、未知操作和错误入口 |
| 文件系统调用收到动态路径，触发 File Access | 文件只能来自宿主原生选择框。验证绝对路径，使用 `lstat` 拒绝符号链接及非普通文件，打开前后核对文件身份及变更。路径转换本身不能证明授权，也不能完全消除竞态 | 验证多选、取消、相对路径、目录、链接、空文件及选择后文件变化 |
| 空数组跨异步调用后元素被推断为 `never`，触发运算类型告警 | 对逐步填充的集合及公开查询结果声明具体类型，统一生成复合标识符。禁止通过强制断言或字符串转换掩盖错误 | 验证空结果、同名不同课程、已删除与首次导入的数据 |

静态扫描仍报告动态文件路径时，应记录数据来源和校验证据并复核规则。不得通过改写导入、隐藏调用或删除检查来消除告警。

## 3. 通用 TypeScript 与 React 风格

### 3.1 命名、排版和文件组织

- React 组件、类、类型及接口使用 `PascalCase`；函数、变量和属性使用 `camelCase`。
- React 组件文件采用 `PascalCase.tsx`；其他业务模块采用 `kebab-case.ts`。
- IPC 通道遵循现有 `domain:action` 命名；数据库字段使用 `snake_case`，跨层对象采用 `camelCase`。
- 沿用相邻源码的排版习惯，通常使用四空格缩进、单引号和省略非必要分号；不对整个仓库进行无关格式化。
- 纯类型导入使用 `import type` 或 `type` 导入标记；不因类型声明引入无必要的运行时依赖。
- 优先复用已有类型、校验器、Result 封装、SDK 与权限表，不新建与现有功能重复的实现。
- 对外公开接口使用清晰的参数和返回类型；内部变量可使用可靠的类型推导。

### 3.2 类型与边界校验

- 保持 `tsconfig.node.json` 与 `tsconfig.web.json` 的 `strict` 模式，不为使某段代码通过检查而降低编译选项。
- 不新增 `any`、双重类型断言、`@ts-ignore`、`@ts-nocheck` 或 `eslint-disable` 作为绕过校验的手段。
- 优先使用类型守卫、可辨识联合、明确的 `Result<T>` 分支及 `satisfies`。
- 对 `Result<T>` 先判断 `result.ok`，之后再读取 `result.data` 或 `result.error`。
- 对未知输入先校验对象形状、字段类型、字符串长度、数值是否有限及是否为安全整数，最后校验业务范围和所有权。
- 使用现有 `validWidgetBounds`、`validDragRegion` 等共享函数，避免主进程与渲染进程采用不同的边界值。
- 对可选字段、数组索引及 Map 查询结果保持合理的空值处理，不假设所有元素和键都存在。

### 3.3 控制流与异步执行

- 使用提前返回减少深层嵌套，避免为了简短而在三元表达式里执行副作用。
- 需要使用返回数据的异步操作应 `await` 或返回 Promise；事件回调不能无意中返回未处理的 Promise。
- 确定需要后台执行时，使用 `void` 作为语句，并提供 `.catch()` 或在异步函数内部处理异常。
- 错误处理应保存有效的错误语义，并使用项目既有的中文错误提示；不向插件暴露堆栈、凭据、敏感网络响应及内部文件路径。
- 使用 `try/finally` 清理请求记录、监听器、计时器及临时资源。预期的取消可按取消语义处理，非预期失败不应被静默吞掉。
- 不以固定延迟替代真实的完成状态、窗口事件、取消信号或所有权验证。

### 3.4 React 与事件订阅

- Hook 只能在组件或自定义 Hook 顶层调用；依赖数组与闭包中实际使用的响应式变量保持一致。
- 组件的订阅、计时器和窗口事件必须有对称的清理操作，避免切页或 StrictMode 重复挂载导致监听器积累。
- 需要订阅并读取初始状态时，优先建立监听，再获取最新状态，并防止较旧的异步结果覆盖刚收到的事件。
- 事件处理器只负责交互和状态更新；权限检查、数据库访问、网络请求等边界逻辑仍由主进程负责。
- 重复使用的组件打开、失败处理等交互逻辑可抽成局部函数，但不要无理由引入全局状态或新依赖。

## 4. 宿主安全与 Electron、IPC 权限边界

本节是项目安全设计要求，并非声称每一项都曾被 Codacy 直接报告。安全校验不能为了降低告警数量而被弱化。

### 4.1 分层与最小权限

| 层级 | 职责 |
| --- | --- |
| `src/shared` | 类型、常量、纯函数、公共校验器 |
| `src/main` | 系统能力、IPC 授权、数据库、网络、身份及资源生命周期 |
| `src/preload` | 受控、最小化的 `contextBridge` 接口 |
| `src/plugin-sdk` | 插件公开 API、消息连接及请求协议 |
| `src/renderer` | UI、交互、插件 iframe 管理及状态订阅 |

新增 API 按共享类型、主进程实现与授权、Preload、SDK、渲染端的顺序接入。通用能力应尽量独立于 具体业务。

- 保留 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false` 等现有窗口安全设置。
- 不向插件暴露原始 `ipcRenderer`、`ipcMain`、`WebContents`、文件系统、Node.js 运行环境或宿主认证对象。
- 不直接将 IPC 事件对象传递至插件回调，只转发已验证且当前插件被允许读取的数据。
- 组件窗口仅暴露 Manifest 已声明且该界面可用的服务；插件安装、卸载、启用及安全模式管理仍由主窗口处理。

### 4.2 IPC 授权

IPC 的主进程授权必须保持显式、默认拒绝的设计。不能仅通过 `channel.startsWith('plugins:')` 或其他前缀自动允许所有未来新增方法。

新增 IPC 操作时检查：

1. 请求是否来自可信宿主窗口与主 frame，而非直接来自外部 iframe。
2. 当前窗口、插件和组件的身份是否对应；不能信任插件自己声明的 `pluginId`。
3. 通道与具体操作是否在白名单中，Manifest 是否具有对应权限，插件是否启用且不处于禁止状态。
4. 输入是否通过运行时验证，目标资源、任务、请求或会话是否属于当前授权主体。
5. 锁定或隐藏的组件是否仅保留允许的读取和资源取消能力；需要写入的操作必须被主进程拒绝。

权限校验不能只依赖渲染层的禁用按钮、iframe `inert` 或界面路由状态。事件广播也应限制在授权的接收者范围。

### 4.3 导航、外部访问与凭据

- 使用 `URL` 解析协议、主机、端口、路径和身份信息；不通过字符串前缀粗略判断目标网站或插件来源。
- 保持插件 iframe 的 CSP 和现有外网拦截机制，外部访问使用受控网络代理或授权网页会话。
- 拒绝未知协议、未授权目标域名及越权重定向。复用宿主身份时，认证注入及刷新只能由主进程按允许的身份源和目标范围执行。
- 不向插件返回明文 Cookie、密码、宿主模型 API Key 或其他宿主认证凭据，也不在日志、错误消息、本地普通存储中记录这些数据。
- 浏览器会话捕获内容、网络请求取消及会话关闭必须校验资源归属，防止同一插件不同窗口相互操作。
- 保持 SQL 查询参数化；不将外部输入直接拼接成 SQL。文件访问需要沿用已有的目录边界和资源验证逻辑。

### 4.4 LLM 请求与取消

- `llmGenerate` 与宿主模型配置权限必须保持分离，插件不能通过生成接口读取或修改宿主凭据。
- 请求身份由可信宿主管理；插件传入的 `requestId` 只在当前连接内使用，不能作为不同 iframe 之间的唯一身份。
- 取消操作必须同时验证插件和连接的请求归属，关闭连接、隐藏或锁定组件、禁用或卸载插件时清理相应资源。
- 在发送前验证角色、消息数组、总输入长度和并发上限；流式输出期间累计检查长度，不能等到生成结束后才限制。
- 保持宿主已有的超时、AbortSignal 及安全模式行为，不引入无限重试或无上限的请求队列。

## 5. 生命周期与并发：不能为通过扫描破坏运行时正确性

`plugin-widgets.ts` 曾出现 `entry.preferences.visible` 已被类型控制流认定为 `true`，但代码实际跨越了 `await` 的场景。不能通过随意删除所有异步后的校验来解决这类问题。

采用明确的生命周期版本和对象身份检查，保证过期异步结果不再修改新状态：

```typescript
const revision = ++entry.revision
entry.preferences.visible = true
const window = createWidgetWindow(entry)

await entry.loading

if (!isCurrentEntry(entry) || entry.revision !== revision ||
    entry.window !== window || window.isDestroyed()) {
    return getWidgetState(entry)
}

window.show()
```

该示例依赖一个必须成立的不变量：隐藏、关闭、销毁及其他使显示请求失效的操作，应先增加 `revision` 或使当前实例失效。新增任何可能改变可见性或窗口实例的操作时，都必须同步维护这一不变量。当前 `PluginWidgetManager` 已有对应的版本和窗口实例判断，修改时优先复用，不另建并行生命周期。

还应检查：

- 等待数据库、网络或用户确认对话框返回后，当前插件是否仍启用、请求主体是否仍有效、窗口是否仍为原实例。
- 组件已隐藏后，旧的窗口加载 Promise 不得重新显示它；加载失败的旧实例不得关闭新实例。
- 锁定、隐藏和关闭应按窗口归属取消请求，不能误取消同一插件其他界面或独立后台任务。
- 资源清理应可重复执行，事件监听器应与注册过程对应，避免重入时重复销毁资源。

## 6. 其他可能触发的告警与预防规范

以下是针对当前项目技术栈整理的前瞻性检查清单，包括 typescript-eslint、ESLint、React 相关规则以及常见安全扫描模式。**这些规则不代表已经出现在本项目 Codacy 报告中，也不代表远程已经启用全部规则。** Codacy 的扫描工具、规则集、严重度和质量门槛由仓库实际配置决定；本地目前没有可用于复现完整远程规则集的 ESLint 或 Codacy 配置文件。

优先级是本指南为代码生成制定的工程优先级，而非 Codacy 实际报告的严重度：

- **P0**：安全边界、权限、凭据、数据完整性和基本运行正确性；新增代码必须首先检查。
- **P1**：类型安全、异步、生命周期和 React 正确性；新增代码应主动预防。
- **P2**：可读性、可维护性、复杂度及配置相关的风格规则；遵循项目已有风格，避免机械重构。

### 6.1 类型不安全、断言与空值（P0/P1）

下表的规则名除另有注明外均属于 `@typescript-eslint`。

| 潜在规则 | 常见触发场景 | 生成代码要求 |
| --- | --- | --- |
| `no-explicit-any` | 使用 `any` 关闭类型推导 | 边界使用 `unknown`，业务数据使用明确类型 |
| `no-unsafe-assignment` | 直接把 `JSON.parse` 或未声明类型的返回值赋给业务对象 | 将结果先声明为 `unknown`，再逐字段校验 |
| `no-unsafe-member-access` | 从 `any` 对象读取字段 | 先确认对象形状及字段类型 |
| `no-unsafe-call` | 调用未经验证的外部函数 | 确认可调用类型、签名及授权来源 |
| `no-unsafe-argument` | 把 `any` 参数传入已定义接口 | 校验并转换后再调用 |
| `no-unsafe-return` | 将 `any` 直接返回给其他模块 | 验证并构造明确的返回结构 |
| `no-unsafe-type-assertion` | 以 `as SomeType` 将未知输入缩窄为业务类型 | 优先类型守卫或逐字段构造；断言不是验证 |
| `no-unnecessary-type-assertion` | 对已经确定类型的变量再使用 `as` | 删除无语义作用的重复断言 |
| `no-non-null-assertion` | 随意使用 `window!`、`result.data!` | 检查真实空值路径后再读取 |
| `no-non-null-asserted-optional-chain` | 使用 `object?.value!` | 不同时表达可能为空和保证非空 |
| `no-redundant-type-constituents` | 联合类型包含被 `any`、`unknown` 或其他成员覆盖的类型 | 保持类型定义准确、无冗余 |
| `no-duplicate-type-constituents` | 重复声明联合或交叉类型成员 | 合并重复成员 |
| `strict-boolean-expressions` | 直接把可空字符串、数字或未知值作为条件 | 按实际语义检查空值、空字符串、长度或布尔值 |
| `no-unnecessary-boolean-literal-compare` | 对确切 `boolean` 类型反复比较 `=== true` | 已验证的布尔变量直接使用；未知输入仍须严格验证 |
| `prefer-nullish-coalescing` | 使用 `||` 给允许 0、false、空字符串的字段提供默认值 | 仅在缺失时回退使用 `??` |
| `prefer-optional-chain` | 复杂重复判空，仅为了访问后续属性 | 在确实可空且语义等价时使用 `?.` |
| `restrict-template-expressions` | 直接把任意对象或未知值插入模板字符串 | 验证后构造字符串 |
| `no-base-to-string` | 将普通对象隐式转换成 `[object Object]` | 明确选取所需字段或采用适当序列化 |
| `ban-ts-comment` | 使用 `@ts-ignore` 等掩盖问题 | 修复类型或调用契约，不添加此类抑制指令 |

错误：先进行业务类型断言，再信任请求的数据。

```typescript
interface TaskRequest {
    pluginId: string
    taskId: string
}

const request = JSON.parse(raw) as TaskRequest
const key = `${request.pluginId}:${request.taskId}`
```

正确：验证对象形状、业务 ID，再构造类型安全的值。

```typescript
function parseTaskRequest(input: unknown): TaskRequest | null {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return null
    if (!('pluginId' in input) || !('taskId' in input)) return null
    if (typeof input.pluginId !== 'string' || typeof input.taskId !== 'string') return null
    if (input.pluginId.length === 0 || input.taskId.length === 0) return null

    return {pluginId: input.pluginId, taskId: input.taskId}
}

const parsed: unknown = JSON.parse(raw)
const request = parseTaskRequest(parsed)
if (!request) throw new Error('任务参数无效')
const key = `${request.pluginId}:${request.taskId}`
```

上述示例只演示类型收窄；真实任务还需使用项目现有 ID 校验器、授权检查和异常处理。不要用手写的浅层校验替代已有完整验证。

如果某个现有共享类型守卫确实验证了全部字段，可以使用该守卫，不必重复逐项检查。`satisfies` 用于验证开发者构造的对象符合类型契约，不能替代外部数据的运行时校验。

### 6.2 Promise、异步回调与异常（P1）

| 潜在规则 | 常见问题 | 生成代码要求 |
| --- | --- | --- |
| `@typescript-eslint/no-floating-promises` | 调用异步函数后不等待、不返回、不处理失败 | `await`、返回 Promise，或有意后台执行并捕获失败 |
| `@typescript-eslint/no-misused-promises` | 将 Promise 当布尔值；向只接受 `void` 的事件或数组回调传入 `async` 函数 | 先等待结果；使用同步回调并显式启动受控异步操作 |
| `@typescript-eslint/await-thenable` | 对非 Promise 值或普通同步函数结果使用 `await` | 根据真实函数签名执行 |
| `@typescript-eslint/return-await` | 在 `try/catch/finally` 中返回未等待的 Promise 导致异常处理时序不正确 | 需要在当前作用域捕获错误或保证清理顺序时明确 `return await` |
| `@typescript-eslint/require-await` | 不需要异步语义的函数被无意义标记为 `async` | 保持真实返回契约，避免没有目的的 `async`；注意规则对实际返回 Promise 的处理 |
| `@typescript-eslint/strict-void-return` | 将返回有意义值或 Promise 的函数交给只使用副作用的回调位置 | 用语句块包装并明确处理结果 |
| `@typescript-eslint/use-unknown-in-catch-callback-variable` | Promise 的 `catch` 参数按 `any` 处理 | 声明为 `unknown`，读取错误字段前判断类型 |
| `@typescript-eslint/only-throw-error` | `throw '错误'` 或抛出无意义的对象 | 生成自己的错误时使用 `Error` 或项目现有错误类型 |
| `@typescript-eslint/prefer-promise-reject-errors` | `reject('错误')` | 使用 `Error` 传递明确的失败原因 |
| ESLint `no-async-promise-executor` | `new Promise(async (resolve, reject) => ...)` | 使用已有 Promise、`async` 函数，或同步 executor 包装真正的回调接口 |
| ESLint `no-unsafe-finally` | 在 `finally` 中 `return` 或主动抛出新异常覆盖原始结果 | `finally` 只执行清理，明确处理清理失败 |
| ESLint `require-atomic-updates` | `await` 前读取共享值，返回后覆盖已经变化的状态 | 使用局部结果、生命周期版本或受控串行操作 |
| ESLint `no-await-in-loop` | 可独立执行的多个操作被不必要地串行等待 | 确认依赖、顺序和资源限制后选择有界并发；必要的串行等待不应强行改为并行 |

错误：

```typescript
if (isReady()) start()
items.forEach(async item => save(item))

button.addEventListener('click', async () => {
    await restore()
})
```

假设 `isReady()`、`save()`、`restore()` 都返回 Promise，则正确的处理方式示例为：

```typescript
if (await isReady()) {
    await start()
}

for (const item of items) {
    await save(item)
}

button.addEventListener('click', () => {
    void restore().catch((error: unknown) => {
        console.error('恢复失败', error)
    })
})
```

此处使用 `for...of` 是为了逐条保存并保持顺序。如果操作之间无依赖，且批次数量或并发已有限制，可使用 `Promise.all` 或现有任务调度器。不能为了消除潜在循环告警而并发开启数量不受控的窗口、网络或 LLM 请求。

对于 `try/catch` 内需要捕获的网络异常：

```typescript
async function loadData(): Promise<Result<Data>> {
    try {
        return await requestData()
    } catch (error: unknown) {
        return {ok: false, error: error instanceof Error ? error.message : '请求失败'}
    }
}
```

业务错误对插件暴露前还应检查是否含有敏感信息。`void promise` 仅表示不使用结果，并不会自动捕获异常，所以应保证 Promise 的失败已被处理。

### 6.3 控制流、变量与可维护性（P1/P2）

| 潜在规则 | 预防方式 |
| --- | --- |
| ESLint `no-unreachable` | 在 `return`、`throw`、`break`、`continue` 后不留不可达业务代码 |
| ESLint `no-constant-condition`、`no-constant-binary-expression` | 检查条件、默认值和逻辑组合是否真正改变结果 |
| ESLint `no-cond-assign` | 不在条件表达式中使用容易误读的赋值 |
| ESLint `no-fallthrough` | `switch` 分支明确 `return`、`break` 或其他合法退出，禁止意外贯穿 |
| ESLint `no-case-declarations` | 有局部变量的 `case` 分支使用 `{}` 独立作用域 |
| `@typescript-eslint/switch-exhaustiveness-check` | 对可辨识联合覆盖全部分支，新增操作时同步更新所有调用方 |
| `@typescript-eslint/no-use-before-define` | 在创建连接、监听器、计时器等资源时先初始化依赖再注册回调 |
| `@typescript-eslint/no-unused-vars` | 删除未使用变量、导入和参数，不为消除告警添加无意义代码 |
| `@typescript-eslint/no-shadow` | 避免局部变量遮蔽插件 ID、连接、窗口、信号等外层关键状态 |
| ESLint `prefer-const`、`no-var` | 不需要重新赋值则用 `const`，可变值使用 `let` |
| ESLint `eqeqeq` | 优先严格相等；严格区分缺失值、字符串和数字标识符 |
| ESLint `no-unsafe-optional-chaining` | 可选链返回值可能为空时，不直接解构、展开或继续强制调用 |
| ESLint `no-self-assign`、`no-duplicate-case` | 不重复赋值给自身，不产生重复操作分支 |
| ESLint `no-empty` | 不保留无理由的空异常处理、空控制流块 |
| `@typescript-eslint/require-array-sort-compare` | 数字列表或业务排序使用明确比较器，避免按字符串误排序 |
| `@typescript-eslint/no-deprecated` | 新增代码不使用当前依赖版本中标记弃用的 API；核对版本实际支持范围 |

处理 IPC 操作联合时，可以使用以下模式保证新增操作不会被遗漏：

```typescript
type WidgetAction = 'show' | 'hide' | 'close'

function handleAction(action: WidgetAction): void {
    switch (action) {
        case 'show': {
            showWidget()
            return
        }
        case 'hide': {
            hideWidget()
            return
        }
        case 'close': {
            closeWidget()
            return
        }
    }

    const exhaustive: never = action
    throw new Error('未处理的组件操作', {cause: exhaustive})
}
```

这里的 `WidgetAction` 必须在 IPC 边界先完成运行时验证。穷尽性检查只针对编译时类型，不能自动防止未授权或任意字符串输入。如果新增操作而未补充分支，`never` 赋值将导致类型检查失败。内部错误的 `cause` 不应未经处理直接返回给插件。

不要通过大范围重命名旧代码来清理可能未启用的风格规则。对于明确需要顺序注册、受控重试或安全拒绝的代码，优先保留其可读语义。

### 6.4 React、Hooks 与界面正确性（P1/P2）

可能由 `eslint-plugin-react-hooks`、`eslint-plugin-react` 或可访问性检查工具报告。不同扫描配置不一定启用这些插件。

| 潜在规则 | 生成代码要求 |
| --- | --- |
| `react-hooks/rules-of-hooks` | Hook 在组件或自定义 Hook 顶层调用，不放进条件、循环和事件回调 |
| `react-hooks/exhaustive-deps` | 依赖数组涵盖实际响应式依赖；需要稳定回调时重构或正确使用 `useCallback` |
| `react-hooks/immutability` | 不直接修改 props、React state 和不可变对象 |
| `react-hooks/purity` | 渲染保持纯净，避免在渲染期间创建随机请求 ID、发起网络请求或触发外部副作用 |
| `react-hooks/refs` | 不在渲染中无条件读取或写入 ref，遵循 React 对初始化的例外 |
| `react-hooks/set-state-in-render` | 不在渲染期间无条件调用 state setter |
| `react-hooks/set-state-in-effect` | 不通过 Effect 同步更新可直接从 props/state 推导的数据 |
| `react-hooks/static-components`、`component-hook-factories` | 不在组件渲染过程中反复定义新组件或 Hook |
| `react-hooks/use-memo` | `useMemo` 返回计算结果，不能用它执行请求和其他副作用 |
| `react-hooks/preserve-manual-memoization` | 重构时保持必要的依赖及已有 memoization 语义 |
| `react/jsx-key` | 列表渲染使用稳定且唯一的业务 `key` |
| `react/no-array-index-key` | 可重排、插入和删除的业务列表不使用数组索引作为标识 |
| `react/no-unescaped-entities` | JSX 文本需要时通过安全的字符实体或字符串表达式表示特殊字符 |
| `jsx-a11y/alt-text` | 有意义的图片具有描述性替代文本 |
| `jsx-a11y/click-events-have-key-events` | 不用只有鼠标可操作的非语义元素替代原生按钮 |
| `jsx-a11y/no-static-element-interactions` | 交互优先用原生 button、input 等语义化控件 |
| `jsx-a11y/label-has-associated-control` | 表单标签与输入控件正确关联 |

错误：重复存储可以直接推导的过滤结果。

```tsx
const [visible, setVisible] = useState<InstalledPlugin[]>([])
useEffect(() => {
    setVisible(plugins.filter(plugin => plugin.enabled))
}, [plugins])
```

正确：若 `visible` 的唯一来源是 `plugins`，直接在渲染时推导。

```tsx
const visible = plugins.filter(plugin => plugin.enabled)
```

不应把所有 Effect 都移除。IPC 订阅、窗口事件、网络读取等需要与外部系统同步的场景仍应使用 Effect，并在清理函数中取消订阅或阻止过期异步结果。重要区别是同步推导数据和外部系统同步，不是简单禁止 Effect 中的所有 state 更新。

```tsx
useEffect(() => {
    const unsubscribe = subscribe(id, next => {
        setState(next)
    })

    return () => {
        unsubscribe()
    }
}, [id, subscribe])
```

以上 `subscribe` 为示意，实际应使用已有 `onChanged`、`PluginConnection` 或 SDK 订阅接口。对于真正稳定的外部函数和模块常量，不需要为假想的依赖问题额外创建 Hook。

### 6.5 安全扫描与数据边界（P0）

安全扫描可能来自 Semgrep 等分析工具或 Electron 相关检查。具体规则 ID 与工具版本及启用配置有关，以下按风险类型归类，不将其误写成已经触发的 Codacy 规则。前一轮 3 条 Security 告警没有详细文本，仍无法确认其实际对应项。

| 风险类型 | 可能命中的代码模式 | 必须遵守的预防措施 |
| --- | --- | --- |
| Electron 沙箱失效 | `nodeIntegration: true`、`contextIsolation: false`、禁用 sandbox、放宽 `webSecurity` | 不为实现普通插件功能降低现有安全配置 |
| IPC 越权 | 处理业务 IPC 时不验证 sender、插件 ID、频道或 Manifest | 使用宿主现有授权入口和显式权限策略 |
| 原始 IPC 暴露 | 在 `contextBridge` 暴露整个 `ipcRenderer` 或任意频道的调用函数 | 仅暴露具体业务方法，不转发 Electron 事件对象 |
| CSP 或导航绕过 | 允许任意 `frame-src`、关闭 CSP、允许未知来源重定向 | 保留插件域和可信宿主的导航约束，禁止任意外部导航 |
| 不安全外部链接 | 直接 `shell.openExternal(pluginInput)` | 使用已有 URL 验证器与所需协议、来源限制 |
| SSRF 与重定向越权 | 向插件给出的 URL 无限制地发送请求或身份凭据 | 校验协议、授权域、端口、身份源及每次重定向；需要时控制真实目标 IP 与 DNS 解析结果 |
| TLS 降级 | `rejectUnauthorized: false`、忽略证书错误、信任任意证书 | 不绕过 TLS 验证；处理实际连接、证书或配置问题 |
| 凭据泄漏与硬编码 | 将真实 API Key、Cookie、Token、密码写入源码、日志或错误文本 | 使用宿主已有安全存储与注入流程，日志只保留必要元数据 |
| XSS / HTML 注入 | 不安全的 `innerHTML`、`dangerouslySetInnerHTML` 或未经安全处理的插件内容 | 优先 React 正常文本渲染；确需 HTML 时沿用安全的清洗与限制策略 |
| 代码注入 | `eval`、`new Function`、字符串形式定时器、可执行的动态脚本 | 不执行插件或外部接口传来的未授权代码；使用现有明确能力接口 |
| 命令注入 | 把外部输入拼接为 shell 命令、任意启动程序 | 若业务确需启动本地程序，使用明确可执行程序、已验证参数及参数数组，不启用 shell 拼接 |
| SQL 注入 | 把外部输入插入 SQL 查询文本 | 使用预编译 SQL 与绑定参数，动态表名或排序字段采用固定白名单 |
| 路径穿越 / Zip Slip | 直接拼接插件提供的文件名、压缩包路径或任意绝对路径 | 使用已有路径校验器、规范化和目录边界检查，考虑符号链接及实际目标 |
| 原型污染 | 对未校验的动态键执行对象深合并、动态原型写入 | 对权限、注册表、插件 ID 等查找优先使用 `Map` 或 own-property 校验，拒绝特殊危险键 |
| ReDoS | 对攻击者可控制的长字符串使用易回溯正则；直接构造不受控的正则 | 限制输入长度，复用已有安全校验表达式，避免嵌套重复等高风险模式 |
| 弱随机标识 | 使用 `Math.random()` 或时间戳生成安全令牌、会话标识 | 安全用途使用 `crypto.randomUUID()` 或 `crypto.getRandomValues()`，并验证身份归属 |
| 资源耗尽 | 无限重试、无界并发、无响应大小或压缩包大小限制 | 设置明确的超时、重试次数、大小、数量、并发与取消机制 |
| 依赖风险 | 新增存在已知漏洞的依赖、无约束升级或修改 lockfile | 尽量零新增依赖，确有需要时核查来源、版本、安全风险和影响范围 |

不要用简单前缀判断域名与路径归属。例如 `url.startsWith('https://example.com')` 不能证明目标主机是 `example.com`。应解析并验证准确的协议与主机，并结合实际业务允许的端口、路径以及重定向限制。

对于文件操作，也不能仅依赖 `candidate.startsWith(root)`：相近名称的同级目录可能得到错误结果。应优先使用已有的 `realpath`、`relative` 与路径边界验证，并明确处理符号链接、解压条目以及平台差异。不能通过放宽路径检查解决插件安装报错。

IPC 参数即使通过类型检查，也不等于调用方具有对应权限。所有外部 ID、资源路径、模型输入和网络地址都应同时接受数据验证与权限验证。

需要记录错误时，只记录解决问题必需的信息，避免直接打印完整认证请求头、连接配置、会话捕获结果及原始用户隐私数据。不应为了调试引入明文凭据文件。

#### 固定来源的认证请求（Codacy / Opengrep · Security / HTTP · Critical）

PR #56 中，`src/main/plugin-submission.ts` 的 `fetch(target, …)` 触发了用户可控 URL 直接传入 HTTP 客户端的告警。上传授权返回的地址和响应中的 `Location` 也属于外部输入。仅在调用方检查来源，无法保证后续新增调用路径也执行相同检查。

- 在读取 Cookie、生成认证头或发送请求前，解析目标并校验 HTTPS、准确的来源（含端口）和用户信息。单独检查协议可拒绝继承 HTTPS 来源的 `blob:` 地址。
- 对仅访问固定服务的请求，从受信任的服务常量创建 URL，按业务需要赋值路径和查询参数。认证与发送使用同一目标。禁止将外部完整 URL 直接交给 HTTP 客户端。仅使用 `new URL(input, base)` 仍允许绝对地址替换来源。
- 禁用自动重定向。逐跳校验需要访问的确认地址。外部存储使用独立上传流程，不携带宿主 Cookie 或 CSRF 令牌。
- 验证正常请求保留签名查询参数，并检查跨域、错误端口、嵌入用户信息和非 HTTPS 请求在读取凭据前被拒绝。

复扫记录（提交 `4233c5e`）：即使通过 `new URL(ELEARNING)` 创建对象，再写入路径和查询参数，Codacy 仍对 `fetch(endpoint)` 报警。固定服务可在调用处显式写出可信 HTTPS 来源，仅拼接已解析的绝对路径与查询串。保持字面量与服务常量一致，修改域名时同步核对。以下写法仍需云端复扫。

```ts
const source = new URL(target)
if (source.protocol !== 'https:' || source.origin !== ELEARNING || source.username || source.password) {
    throw new SubmissionError('拒绝向非 eLearning 地址发送认证请求')
}
const resource = source.pathname + source.search
return fetch(`https://elearning.fudan.edu.cn${resource}`, {
    method: body ? 'POST' : 'GET', headers: authenticated(accounts, source.href),
    body, signal, redirect: 'manual'
})
```

### 6.6 风格、复杂度与重复代码（P2）

| 潜在规则或指标 | 处理建议 |
| --- | --- |
| `@typescript-eslint/consistent-type-imports` | 类型单独导入或使用 `type` 标记，保持当前项目的混合导入风格 |
| `@typescript-eslint/consistent-type-definitions`、`consistent-type-assertions` | 沿用相邻模块的 `interface`/`type` 与断言约定；最终以实际配置为准 |
| `@typescript-eslint/no-inferrable-types` | 类型已明确推导时不重复标注局部变量，例如 `const count = 0` |
| `@typescript-eslint/prefer-readonly` | 初始化后不再修改的实例字段使用 `readonly`，不误标真正可变的状态 |
| `@typescript-eslint/prefer-for-of`、`prefer-includes`、`prefer-find` | 语义等价时选择清晰的集合操作，不为了形式改变顺序或控制流 |
| `@typescript-eslint/no-shadow`、`naming-convention` | 命名反映职责，避免过短或易混淆的标识符 |
| ESLint `no-else-return`、`no-lonely-if` | 简化可安全提前返回的控制流 |
| ESLint `complexity`、`max-depth` | 权限校验、数据转换、窗口生命周期等分离职责，避免巨型分支函数 |
| ESLint `max-params`、`max-lines-per-function` | 参数过多且有共同语义时考虑明确的输入对象，必要时拆分函数 |
| Codacy 复杂度指标 | 新增功能具有一定复杂度是正常的，关注不必要的条件组合和过深嵌套 |
| Codacy 重复代码指标 | 复用真正相同的业务逻辑，不为消除表面相似而引入不合理抽象 |
| Codacy 覆盖率或差异覆盖率门槛 | 如果仓库实际启用了该门槛，按要求提供有效的测试，并确认真实分析结果 |

并非所有风格规则能够同时启用；例如项目既有的接口声明方式、缩进和单双引号限制必须以真实规则配置为准。当前指南不要求对全仓库应用未经确认的 Prettier、ESLint stylistic 或其他规则，也不新增工具依赖来改变 CI 行为。

### 6.7 优先检查的项目文件与场景

结合当前 FduNav-Desktop 架构，新功能提交前应特别检查下列区域。这是检查清单，不是当前源码已存在问题的断言。

| 代码区域 | 重点检查 |
| --- | --- |
| `src/main/database.ts` | JSON 解析的未知类型、空值、SQL 参数、事务及提交后的通知时机 |
| `src/main/index.ts`、`business-handlers.ts` | IPC sender、窗口身份、事件回调、导航、退出时清理 |
| `src/main/plugin-access.ts`、`plugin-network.ts`、`plugin-browser.ts` | 外部 URL、请求 ID、会话归属、超时、取消、凭据及网络安全 |
| `src/main/plugin-widgets.ts` | 并发显示、关闭、销毁、恢复、状态持久化及窗口归属 |
| `src/main/plugin-widget-authorization.ts`、`plugin-navigation.ts` | 未知通道默认拒绝、权限与真实来源验证 |
| `src/main/plugin-llm.ts` | 未知请求验证、并发限制、流式输出限制、请求取消和敏感配置 |
| `src/preload/index.ts` | 最小接口、回调语句块、未绑定方法、事件对象隔离和解除订阅 |
| `src/plugin-sdk`、`src/renderer/src/plugins` | MessagePort 生命周期、声明前引用、不同连接请求隔离、异步清理 |
| `src/renderer/src` 的 React 页面 | Hook 依赖、派生状态、稳定 key、不可变更新及事件回调 |
| 宿主市场索引与安装包校验 | 检查来源、ID、权限、版本、入口路径、解压边界和包大小限制 |

本次对现有源码做了只读模式搜索：JSON 解析、Promise 异常处理、可选链、IPC 和外部链接调用均为实际涉及的开发场景，因此优先加强这些部分。但文本搜索不是类型感知静态分析，不能据此把匹配到的代码直接认定为告警。

## 7. 开发与验证流程

### 7.1 开始修改前

涉及 API 时，先列出现有接口、能力缺口和可复用场景，依次评估直接复用、组合、扩展和新增。

1. 阅读本指南与宿主仓库的开发文档，确认当前 Git 分支和工作区已有改动。
2. 明确需求的最小范围，用实际源码验证已有 API、类型、权限表和事件契约。
3. 对照现有同类模块命名、排版、错误提示及返回结构；优先在原文件修改或抽取职责明确的小模块。
4. 如任务涉及插件权限或 IPC，识别受影响的调用方、边界输入、取消逻辑和安全状态。

### 7.2 实现过程中

每次修改公共契约时，对照第 1.2 节检查业务细节是否泄漏到公共层，并验证不同调用方的权限、状态与取消操作相互隔离。

按照下列顺序自检每个新增或修改的函数：

1. 是否需要返回值？如果是 `void` 副作用回调，使用语句块。
2. 是否有真实可空值？删除已明确非空对象的冗余条件，保留外部输入校验。
3. 是否存在 `unknown`？先收窄和验证，再参与运算、访问字段或构建键。
4. 是否把对象方法作为值传递？使用箭头函数或明确绑定 `this`。
5. 是否存在异步等待、订阅和资源销毁？检查所有权、取消、过期结果及清理路径。
6. 是否改动了权限、凭据、网络目标或公开 API？确保没有扩大原有权限或破坏现有功能。

### 7.3 完成后

在 `FduNav-Desktop/` 目录下执行以下检查与构建命令。

```bash
npm run typecheck
npm run build
git diff --check
git status --short
```

宿主的 `npm run build` 已包括类型检查，单独执行 `typecheck` 可用于快速定位问题。结合实际 PR 的目标分支查看此次新增和修改的代码，不应为历史无关问题进行全仓库格式化。

对变更涉及的场景执行必要的回归验证：

| 变更范围 | 至少覆盖的场景 |
| --- | --- |
| 输入校验、数据库 | 合法值、空值、异常 JSON、类型错误、范围边界 |
| IPC 与插件权限 | 未声明权限、错误插件 ID、未知通道、非授权窗口、锁定后的读取与写入 |
| 网络与网页会话 | 非法请求 ID、跨窗口取消、目标域名与会话归属、超时与取消 |
| 桌面组件 | 创建、加载、隐藏、关闭、重开、锁定、恢复及加载期间状态变化 |
| LLM | 合法与非法请求、重复编号、跨连接隔离、流式长度限制、取消及清理 |
| React 与 Preload | 事件订阅、解除订阅、重复挂载、桥接参数转发及 `this` 绑定 |

构建或模拟测试通过不代表 Codacy 扫描通过，也不代表已完成真实 Electron 界面交互测试。必须如实区分三者。在本地缺少远程完整规则集时，依据实际规则文本和源码进行预检查，待 PR 重新扫描确认新增问题数。不得声称未执行的测试已经通过。

### 7.4 变更约束

- 不新增非必要的第三方依赖、迁移、兼容代码或解释性源码注释。以最新版接口为服务目标。
- 不删除项目原有测试。所有测试通过后，删除本轮新增的临时测试代码。用户明确要求保留的正式测试除外。
- 不新增代码注释。未经用户明确要求，禁止新增或修改任何文档。具体范围及检查方法见开头的强制要求。
- 不改动 Codacy 规则、严重度、忽略清单或质量门槛来掩盖真实问题。
- 不将格式修复与需求无关的重构混入同一变更，不擅自提交、推送或修改其他分支。

## 8. 提交与发布检查表

按改动范围逐项核对，未执行的验证应明确标注。

- [ ] 已核对受影响的宿主模块、调用方、权限、版本及接口文档。
- [ ] 已核对工作区、暂存区及未跟踪文件。本轮没有未经授权的文档变更，提交中没有夹带用户原有改动。
- [ ] API 变更已说明复用方案，并用第二个场景验证公共契约。新增接口已说明现有能力的缺口。
- [ ] 服务差异已封装在适配器或业务模块中，公共接口保留明确的类型、运行时校验与最小权限。
- [ ] 已验证界面异常状态、数据同步和跨版本更新顺序。
- [ ] 发布前已验证安装包内容与实际安装流程。

- [ ] 所有新增副作用箭头函数均使用带花括号的函数体。
- [ ] 无冗余的恒真、恒假判断和不必要的可选链。
- [ ] 外部数据仍经过真实的运行时类型与业务校验，未通过断言绕过检查。
- [ ] 未在运算、标识符及存储键中直接使用未知类型。
- [ ] 未传递未绑定的方法，Preload 仍仅暴露允许的接口。
- [ ] Promise 异常、取消、监听器和资源销毁均有合理处理。
- [ ] 无未处理的 Promise、错误的异步事件回调、不可达代码或未完成的联合类型分支。
- [ ] React Hook 调用顺序、依赖数组、状态派生、列表 key 及订阅清理符合正确语义。
- [ ] IPC 新接口已加入明确的权限策略，不向插件开放宿主凭据或原始系统能力。
- [ ] 固定来源的认证请求在读取凭据前验证目标，使用可信来源重建 URL，逐跳检查重定向。
- [ ] 外部 URL、SQL、文件与压缩包、命令参数、敏感日志、资源限制均已按实际涉及范围检查。
- [ ] 未改变现有组件锁定、隐藏、恢复及后台任务的生命周期语义。
- [ ] 已通过 TypeScript 类型检查、完整构建和 `git diff --check`。
- [ ] 已完成相关回归验证并清理本轮临时测试文件。
- [ ] 提交前已检查实际差异，创建 PR 后按仓库配置核对 CI 和静态分析结果。

## 9. 规则参考

- [typescript-eslint: no-confusing-void-expression](https://typescript-eslint.io/rules/no-confusing-void-expression/)
- [typescript-eslint: no-unnecessary-condition](https://typescript-eslint.io/rules/no-unnecessary-condition/)
- [typescript-eslint: restrict-plus-operands](https://typescript-eslint.io/rules/restrict-plus-operands/)
- [typescript-eslint: unbound-method](https://typescript-eslint.io/rules/unbound-method/)
- [typescript-eslint：完整规则索引](https://typescript-eslint.io/rules/)
- [ESLint：完整规则索引](https://eslint.org/docs/latest/rules/)
- [React：eslint-plugin-react-hooks](https://react.dev/reference/eslint-plugin-react-hooks)
- [Electron：安全指南](https://www.electronjs.org/docs/latest/tutorial/security)
- [Codacy：规则配置说明](https://docs.codacy.com/repositories-configure/configuring-code-patterns/)
- [FduNav 开发文档](docs/development.md)

项目架构、接口或质量要求变化时，同步更新相关章节。新发现的缺陷应记录触发条件、修复方式和验证方法。

## 附录 A. Codacy 历史告警统计

早期桌面组件 API 合入后，Codacy 汇总显示 16 个新增问题，其中 ErrorProne 13 个、Security 3 个。该汇总未提供每条规则及具体位置，不能据此判断三个安全告警的确切原因。

后续扫描提供了 18 条可定位的具体告警。按照实际告警文本分类如下（规则名称依据对应的 typescript-eslint 官方文档识别，并非从 Codacy 配置导出的完整规则清单）：

| 告警 | 对应规则 | 数量 | 主要位置 |
| --- | --- | ---: | --- |
| 返回 `void` 表达式的简写箭头函数 | `@typescript-eslint/no-confusing-void-expression` | 10 | 主进程、Preload、React 事件回调及 Promise 异常处理 |
| 恒真的条件判断 | `@typescript-eslint/no-unnecessary-condition` | 2 | `database.ts`、`plugin-widgets.ts` |
| 非空对象上的冗余可选链 | `@typescript-eslint/no-unnecessary-condition` | 1 | `index.ts` |
| `unknown` 参与 `+` 运算 | `@typescript-eslint/restrict-plus-operands` | 2 | `plugin-access.ts` |
| 未绑定的方法引用 | `@typescript-eslint/unbound-method` | 3 | `preload/index.ts` |
| **合计** |  | **18** |  |

这两次扫描不是同一份报告，不应合并计数。项目当时的 Codacy 质量门槛为新增问题数 0，因此中严重度问题也必须处理。以后如规则或门槛发生变更，以实际 PR 检查结果为准。
