---
name: bilibili-browser-comment
description: 用 agent-browser 发布 B站视频/动态图片评论（API image_paths 的兜底路径），自动注入 MCP Cookie 并返回 rpid/has_image。
whenToUse: 当用户要求带图评论，而 mcp__bilibili__post_comment 的 image_paths 失败、被限流或结果仅自己可见时。
---

# B站浏览器图片评论（兜底）

## 什么时候用

优先用 `post_comment` 的 `image_paths`：MCP 直接上传 BFS 并随 `pictures` 发布，支持视频/动态、最多 9 张。只有以下情况走本 skill 的浏览器路径：

- `post_comment` 图片上传失败，或发布被风控；
- 图片评论返回 `state=17` / 匿名看不到（API 路径被限流）；
- 页面端有额外风控 token（`b_wet`、`x-bili-metadata-gaia-bin`）时更稳。

不要用纯 API 反复重试碰运气。

## 前置条件

- `agent-browser` 可用：`npm i -g agent-browser`；`agent-browser doctor` 能识别系统 Chrome 即可，不必再装 Chrome for Testing。
- Node.js 24+。
- MCP Cookie 有效（`login_qr` 扫码登录后写入 `cookies.json`；也可用 `--cookie-file` 或 `BILI_COOKIE`）。
- 本地图片存在，支持 jpg/jpeg/png/gif，单张建议小于 20MB。

### Windows

脚本内部用 `spawn` 调 agent-browser；npm 的 `.cmd` shim 在 Windows 上会 `ENOENT`。要把可执行文件显式指给脚本：

```bash
node scripts/post-image-comment.mjs \
  --agent-browser "C:/.../node_modules/agent-browser/bin/agent-browser-win32-x64.exe" ...
# 或设置 AGENT_BROWSER_BIN 为同一路径
```

路径在全局 npm 的 `node_modules/agent-browser/bin/` 下；`agent-browser doctor` 可确认。

## 用法

```bash
node scripts/post-image-comment.mjs \
  --url https://www.bilibili.com/video/BV1ZN4y1x74v/ \
  --image /path/to/comment.jpg \
  --text "喵"
```

- `--quiet` 只输出 `rpid=... has_image=...`。
- `--probe --url <页面>` 检查 agent-browser、Cookie 注入和页面打开，不发评论。
- 其他参数：`--cookie-file` / `--no-cookie` / `--cookie-domain` / `--timeout` / `--agent-browser`。

## 行为与判定

- 脚本注入登录 Cookie、打开页面，在页内上传图片并跟踪 `upload_bfs`；发布前拦截 `/x/v2/reply/add`，请求体没有带 URL 的 `pictures` 就中止，不会静默发成纯文本。
- 成功返回 `rpid`、`state`、`has_image`、`picture_count`、`pictures`、`link`。
- `has_image=false` 时退出码为 2：可能已发出但图片未确认，先查评论列表，**不要直接重试**。
- 发布后用 `comments` 按时间回读，确认 `pictures` 非空、`state` 正常；要验证他人可见性，换账号看。

## 失败处理

- agent-browser 不存在：`npm i -g agent-browser`，再 `agent-browser doctor`。
- Cookie 过期：用 `login_qr` 重新扫码，或传有效 `--cookie-file`。
- 找不到评论框/图片按钮：确认已登录、评论区开放；页面改版时优先查 `bili-comments` shadow DOM。
- `12051 重复评论`：同一账号在同一目标刚发过相同文字；换文案或隔开时间，别反复重试。
- `评论请求没有 pictures，已阻止发布`：图片没挂到表单；刷新后重试，或用 `agent-browser upload` 手动上传。
- 等待 `__biliResult` 超时：可能已发出，先查评论列表，**不要直接重试**。

## 不要做

- 不要用纯 API 重试图评；
- 不要在上一条结果未确认时重复执行；
- 不要移除“无 pictures 则中止”的保护。
