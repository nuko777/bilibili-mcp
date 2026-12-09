---
name: bilibili-login
description: 通过 MCP 的 login_qr 工具扫码登录 B站：工具调用外部 agent-browser 返回二维码，用户扫码后 login_qr_check 写入本地 Cookie。
whenToUse: 当 mcp__bilibili__* 返回未登录，或首次使用、Cookie 过期需要重新登录时。
---

# B站扫码登录

登录由两个 MCP 工具完成；MCP 不直接读取你日常浏览器的 Cookie。`agent-browser` 是**外部依赖**，本工具只调用它：先安装（`npm i -g agent-browser`，或设置 `AGENT_BROWSER_BIN`），并准备可用的 Chrome（`agent-browser doctor` 可检查）。

## 流程

1. 调用 `login_qr`（无参数）：通过 agent-browser 打开 B站登录页（国内），返回二维码图片，约 3 分钟有效。
2. 把二维码给用户扫；扫码并在手机确认。**不要轮询**，等用户回复。
3. 用户确认后调用 `login_qr_check`：
   - 已登录：Cookie 写入 `cookies.json`，关闭浏览器，返回昵称/UID；
   - 未登录：返回 `is_login: false`，可再检查一次；二维码过期就重新 `login_qr`。
4. 调用 `auth_status` 复核。

## 注意

- 二维码过期或用户说扫不了：重新 `login_qr`，不要复用旧图。
- `login_qr` 只负责展示二维码，不等待扫码；`login_qr_check` 只检查一次，不循环。
- 每日首次 `auth_status` 会刷新 `bili_ticket` 并静默写回 Cookie，不需要额外命令。
- agent-browser 不可用时会返回明确错误（含安装提示）；不要改用其他方式伪造 Cookie。

## 安全

- Cookie 等价账号密码；工具只返回元数据，不返回 Cookie 值。
- 二维码只发给当前用户，用完不用保存。
- 只登录当前用户自己的账号，不做多账号池或批量操作。
