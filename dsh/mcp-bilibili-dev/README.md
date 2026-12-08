# B 站 MCP（本地开发连接）

本组合包把本机仓库 `D:\Workspace\bilibili-mcp` 接入 DSH：插件通过 `ctx.mcpManager.register()` 把仓库里的 `src/server.mjs` 注册给 DSH 的 MCP manager，而不是运行 npm 上的 `@lobo777/bilibili-mcp`。

面向用户的正式版就是本仓库这个 npm 包（`@lobo777/bilibili-mcp`，在 **插件 → 添加插件** 里按包名安装）。两者注册的 `serverName` 都是 `bilibili`，同一个 profile 只能启用一个。

- 工具名：`mcp__bilibili__*`（29 个读取工具 + 19 个写入工具）
- 登录态：沿用 `%APPDATA%\bilibili-mcp\cookies.json`（由 `bilibili-login` skill 或 `node scripts/cookie.mjs` 写入）
- 写入类工具默认 dry-run，只有 `confirm=true` 才真正执行
- 单个工具调用超时 180 秒，适合字幕、关键帧这类慢接口

## 改了代码怎么生效

MCP 子进程在连接建立时启动，源码改动不会进入已在运行的进程：

1. 在 **插件** 页把本插件停用再启用（等价于重建连接），或
2. 重启 `dsh web`。

如果工具集合本身变了（新增/删除工具），同样需要重载连接，模型才能看到新工具。

## 调试时自动重启（可选）

把 [`index.mjs`](index.mjs) 里的 `args` 改成：

```js
args: ['--watch', serverEntry],
```

这样 `src/` 下的模块变化时 Node 会在同一个 stdio 管道里重启子进程；正在进行的工具调用会失败，但下一次调用即可用新代码。DSH 重启时 `--watch` 的孙进程可能残留，需要时手动结束。

## 换成 npm 版本

停用或卸载本组合包，然后安装正式版插件（在 **插件 → 添加插件** 里输入 `@lobo777/bilibili-mcp`）。两者不能同时启用。

## 移除

在 **插件** 页移除本组合包；删除后 profile 里不再有这条 MCP 连接。
