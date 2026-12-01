# 本地功能插件

两个插件使用 FduNav 的插件页面和服务权限机制加载。

| 插件 | ID | 权限 |
| --- | --- | --- |
| 树洞推荐 | local.fdunav.treehole | accounts、research |
| 选课助手 | local.fdunav.course-planner | accounts、timetable |

`npm run build:plugins` 将可安装的插件目录生成到 `resources/feature-plugins/treehole` 和 `resources/feature-plugins/course-planner`。应用的开发启动和完整构建也会运行此步骤。

首次启动会安装并启用这两个插件。之后可在设置的插件管理中分别禁用、卸载，或从上述文件夹重新安装。卸载后的插件会保留用户数据，后续启动尊重卸载状态。

原树洞偏好、点击记录、自定义专区和选课草案会在第一次打开对应插件时迁移到插件独立的宿主存储空间。存储仍按原来的账号键区分。

树洞模型、分词表和推理线程脚本随树洞插件分发。评分服务只从已启用的插件包加载资源，禁用或卸载时释放模型。账号认证和网站访问通过本版本宿主的 research、timetable 服务完成，包含 research.posts、research.scorePosts、research.searchCandidates 和 timetable.courseBatch。

插件页面使用 SDK 的 `client.storage.read()`、`client.storage.write(key, value)` 保存数据，宿主按插件 ID 隔离存储。

迁移回归测试使用临时账号与模拟帖子、课程，通过真实插件协议和消息桥验证安装、数据迁移、禁用、卸载、重装与连续换班。

```powershell
npm.cmd run build
node_modules\.bin\rolldown.cmd tests/feature-plugins.ts --format cjs --external electron --platform node --file .test-output/feature-plugins.cjs
node_modules\.bin\electron.cmd .test-output/feature-plugins.cjs
```
