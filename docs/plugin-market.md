# 插件市场

插件列表在主仓库根目录的 `plugins.json`。列表只存四个字段，不存版本、哈希、权限或下载地址。

```json
{
  "schema": 1,
  "plugins": [
    {
      "id": "top.cpjinan.rhinelabui",
      "name": "莱茵生命 UI",
      "description": "莱茵生命主题的 FduNav 整窗界面。",
      "repo": "https://github.com/CPJiNan/FduNav-Plugin-RhineLabUI"
    }
  ]
}
```

作者名由 `repo` 的 GitHub owner 推导，不单独存储。

## 仓库要求

1. 公开 GitHub 仓库；
2. 仓库根目录有 `plugin.json`，其中 `id` 必须和列表一致；
3. 仓库有 Release，最新 Release 的资产名必须是 `package.zip`。

## 客户端安装

1. 读 `plugins.json`；
2. 请求 `https://raw.githubusercontent.com/<owner>/<repo>/HEAD/plugin.json`，核对 `id`；
3. 下载 `https://github.com/<owner>/<repo>/releases/latest/download/package.zip`；
4. 本地解包，核对包内 manifest 的 `id` 也与列表一致；
5. 安装后如果权限/界面发生变化，插件会被停用；重新启用时再确认。

每个插件安装是两次应用层资源获取（根目录 manifest + 包）；包内 id 校验是本地解包检查，不增加请求。列表另算一次。GitHub Release 资产可能先 302 到对象存储，实际 HTTP 跳转可能更多；不调用 GitHub API、不查哈希。

## 提交

- PR 只改 `plugins.json`，加四个字段；
- 不提交 zip、不填版本/哈希；
- 维护者检查仓库公开、根目录 `plugin.json` 的 id 匹配、最新 Release 有 `package.zip`；
- 通过后合并，客户端刷新列表即可看到。

## 信任边界

- 市场不审查代码，也不保证插件安全；
- 列表不锁版本/哈希，作者发新 Release 后客户端会装到最新版；
- 权限/界面变化时安装后会自动停用，重新启用时再确认；
- 发现恶意行为时移除列表条目；只影响后续发现和安装，不会卸载已安装副本，列表有 5 分钟缓存。
