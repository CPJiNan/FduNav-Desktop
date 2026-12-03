# 插件任务 API（建议上游采纳）

> 目标：让插件把「可取消的异步工作」交给宿主执行，页面只负责启动、查看与取消。
> 页面可以被销毁，任务不随页面死亡。

## 为什么需要

插件页面运行在 iframe 里，切换页面即卸载：

```
页面内 setTimeout → 页面销毁 → 定时器消失 → 后续请求不再发出
```

而此前已经交给宿主（主进程）的请求仍可能成功，于是出现「服务端有记录、插件不知道」的僵局。
这不是网络权限问题，而是**任务生命周期与页面耦合**。

## 接口

```ts
interface PluginTasksAPI {
    start(input: {pluginId: string; type: string; input?: unknown}): Promise<Result<{taskId: string}>>
    list(pluginId: string): Promise<Result<TaskSnapshot[]>>
    get(input: {pluginId: string; taskId: string}): Promise<Result<TaskSnapshot | null>>
    cancel(input: {pluginId: string; taskId: string}): Promise<Result<{requested: boolean}>>
}

interface TaskSnapshot {
    taskId: string
    type: string
    state: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelling' | 'cancelled'
    createdAt: number
    startedAt?: number
    finishedAt?: number
    progress?: {step: number; total: number; label?: string; nextAt?: number}
    result?: unknown
    error?: string
    events?: {at: number; text: string}[]
}
```

## 语义

| 方法 | 语义 |
|---|---|
| `start` | 立即返回 `taskId`，任务在宿主内执行；同一插件同类型只允许一个运行中任务 |
| `list` | 返回该插件的任务快照（含刚启动但页面还没拿到 id 的），用于**切页后找回** |
| `get` | 单任务详情，`list` 已足够时可不实现 |
| `cancel` | 置 `cancelling` → 执行取消动作 → `cancelled`；取消动作失败则回到 `failed` 并带错误 |

`events` 只保留最近 N 条，避免内存膨胀；如需完整日志由插件自行落 `storage`。

## 宿主侧实现要点

1. 任务登记 `Map<taskId, TaskRecord>`，主进程只存状态，**不持有任何 WebContents 引用**；
2. 业务由插件工作页执行，主进程不感知具体请求；
3. 任务归属 `pluginId`，`list`/`get`/`cancel` 必须校验，禁止跨插件访问；
4. 应用退出时把未终结任务标 `failed('应用退出')`，避免下次打开看到“永远在跑”；
5. 任务完成后保留最近 20 条快照，供页面展示“上次结果”。

## 参考实现（本仓库）

- `src/main/plugin-tasks.ts`：任务表、排队、领取、进度、完成、取消、退出清理
- `src/shared/plugin-tasks.ts`：任务状态与快照类型
- `src/plugin-sdk/index.ts`：`client.tasks` 封装（含工作页协议 `take` / `progress` / `finish`）

## 验收

1. 提交任务后立即切换页面 → 返回时 `list()` 能看到 `running` 或已完成；
2. 重新打开页面 → 通过 `list()` 找回同一 `taskId`，不产生新任务；
3. 取消 → 状态先 `cancelling` 后 `cancelled`，且不再发出后续请求；
4. 禁用插件 / 退出应用 → 任务被终止并标记原因。
