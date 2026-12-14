# 插件统一服务 API

插件通过 `service` 选择宿主已注册的服务，通过 `operation` 选择服务操作。宿主按操作类型决定允许的入口和权限。插件不能指定认证请求的目标 URL、Cookie、CSRF 凭据或本地文件路径。

## 调用约定

每个请求都需要 `requestId`，长度为 1 到 80 个字符，允许英文字母、数字、下划线和短横线。同一插件的并发请求应使用不同的编号。`params` 可省略，提供时为字符串键值对。TypeScript 的返回值泛型用于描述预期结果，实际数据由服务适配器校验。

```ts
const requestId = crypto.randomUUID()
const files = await client.net.request<RemoteFile[]>({
    service: 'elearning',
    operation: 'attachments',
    requestId,
    params: {courseId, assignmentId}
})
```

可用 `client.net.abort(requestId)` 取消当前窗口中的请求。写入一旦发往服务器，取消本地等待无法撤销服务器上的操作。回执异常时先核对原页，避免重复提交。

## 权限与 eLearning 操作

作业助手 2.0 需要新版宿主。清单的 `apiVersion` 保持为 1，`hostPermissions` 包含 `https://elearning.fudan.edu.cn`，`accessPermissions` 包含 `net`、`fudan-uis` 及下表所列权限。除列表外，各操作均需要字符串参数 `courseId`、`assignmentId`。

| SDK 入口 | 操作 | 附加权限 | 结果 |
| --- | --- | --- | --- |
| `net.request` | `assignments` | `service-read` 及普通权限 `todos` | 已排除在宿主删除的作业，插件再按提交状态筛选 |
| `net.request` | `submission` | `service-read` | 当前账号的提交状态和免交标记 |
| `net.request` | `attachments` | `service-read` | 题目附件编号与名称 |
| `net.request` | `submitText` | `service-write` | 另传 `text`，用户确认后返回提交回执 |
| `transfer.upload` | `submitFiles` | `service-write`、`file-upload` | 原生多选后上传并提交一次，返回回执 |
| `transfer.download` | `attachment` | `file-download` | 另传 `fileId`，返回 `{bytes, type}` |
| `browser.openResource` | `assignment` | `resource-open` | 打开作业原页 |

两种提交方式在用户取消时返回 `null`，成功时返回 `{submittedAt, attempt}`。文件选择和上传属于同一次调用。插件无法缓存选择授权或将选中的文件改投其他目标。

## 接入新服务

在主进程实现 `ServiceAdapter`，声明固定来源、身份和操作表，并在 `plugin-services.ts` 的 `services` 中注册。操作从 `read`、`write`、`upload`、`download`、`open` 中选择一种，可另设普通权限与超时时间。已有操作类型可以直接复用 SDK 和 IPC。

适配器负责校验参数、资源归属、写入确认和回执。复旦认证只读请求可调用 `context.query`，按服务固定地址生成请求。跨异步步骤使用 `context.check()`，可取消的网络操作传入 `context.signal`。文件选择可复用 `plugin-files.ts` 的 `selectFiles`。身份、服务端上传协议或业务规则不同的部分保留在各自的适配器内。
