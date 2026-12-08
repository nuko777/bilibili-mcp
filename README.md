# bilibili-mcp

[![CI](https://github.com/nuko777/bilibili-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/nuko777/bilibili-mcp/actions/workflows/ci.yml)
[![npm beta](https://img.shields.io/npm/v/@lobo777/bilibili-mcp/beta?label=npm%20beta)](https://www.npmjs.com/package/@lobo777/bilibili-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

一个面向 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai) 以及任意 MCP 客户端的 Bilibili MCP Server。

- Node.js >= 20.10（推荐 24），**零运行时依赖**
- stdio JSON-RPC 2.0，可直接接入 DSH、Claude Desktop、其他 MCP 客户端
- 29 个只读工具 + 19 个写工具
- 支持排行榜、热门、每周必看、视频信息/字幕/关键帧/九宫格/弹幕、评论、搜索、用户、关注、收藏夹管理、通知、私信、动态流
- 写操作默认 dry-run，只有 `confirm=true` 才执行
- 登录态由外部 skill/脚本注入，MCP 本身不读取浏览器、不解密 Cookie 数据库

> 本项目是个人向工具，不是 B 站官方 SDK。接口可能随 B 站调整而变化；使用前请阅读下方 [安全说明](#安全)。

## 快速开始

要求 Node.js >= 20.10（推荐 24）。可选安装 `ffmpeg` 并加入 PATH，或设置 `BILI_FFMPEG`，用于视频关键帧裁切。

### 接入 DSH（插件方式）

DSH 里按包名安装即可，不用克隆仓库、不用全局安装，也不用改 profile：

1. DSH → **插件** → **添加插件** → **安装第三方插件**
2. 输入 `@lobo777/bilibili-mcp`（也可以写 `@lobo777/bilibili-mcp@beta`），点安装
3. **插件** 页出现「B 站 MCP」后，工具以 `mcp__bilibili__*` 出现（48 个：29 读 + 19 写）

插件把包里自带的 `src/server.mjs` 注册给 DSH 的 MCP manager，运行的就是安装到 profile 里的这个版本，不需要额外安装或下载。

- 登录态、Cookie 和写操作 dry-run 规则见下文，插件不改变这些行为。
- 卸载：**插件** 页卸载「B 站 MCP」。
- 维护者本地开发：用 [`dsh/mcp-bilibili-dev`](dsh/mcp-bilibili-dev)，它同样通过 MCP manager 注册，但跑的是工作区代码；两者 `serverName` 都是 `bilibili`，同一时间只能启用一个。

### 接入其他 MCP 客户端

任何支持 stdio 的 MCP 客户端都可以直接运行包里的 `bili-mcp`；从源码目录运行时，把命令换成 `node`、参数写 `src/server.mjs`。

```json
{
  "mcpServers": {
    "bilibili": {
      "command": "bili-mcp",
      "args": []
    }
  }
}
```

### 从源码运行

```bash
git clone https://github.com/nuko777/bilibili-mcp.git
cd bilibili-mcp
npm test          # 50 个离线测试，不需要登录
npm start         # 启动 stdio MCP Server
```

## 登录态

MCP 只消费登录态，不提取登录态。推荐流程：

1. 按 `bilibili-login` skill 选择一种方式：
   - 有 `agent-browser`：打开海外登录页扫码，用统一脚本导入并校验；
   - 有 `chrome-devtools` MCP：从已登录页面的 `nav` 请求读取 Cookie；
   - 或由用户在自己的终端执行 `node scripts/cookie.mjs --save --verify`。
2. 校验：

```bash
# agent-browser：直接管道
agent-browser cookies get | node scripts/cookie.mjs --save --verify

# 手动 / chrome-devtools：命令会等待 stdin，粘贴 Cookie 后 Ctrl-D / Ctrl-Z+Enter
node scripts/cookie.mjs --save --verify

# 非交互：从文件或 here-doc 读 stdin
cat cookie-header.txt | node scripts/cookie.mjs --save --verify
```

Cookie 文件位置：

- Windows: `%APPDATA%\bilibili-mcp\cookies.json`
- macOS/Linux: `~/.config/bilibili-mcp/cookies.json`
- 可用 `BILI_CONFIG_DIR` 覆盖。

也支持环境变量：`BILI_COOKIE`（完整 Cookie 头，优先级最高），或 `BILI_SESSDATA` / `BILI_JCT` / `BILI_DEDEUSERID` / `BILI_BUVID3` / `BILI_BUVID4`（与文件合并）。

运行中的 MCP 会检查 `cookies.json` 的 mtime，文件更新后自动重载；若客户端仍显示旧登录态，重连 MCP。完整 `BILI_COOKIE` 在进程生命周期内固定；只设置单项 `BILI_*` 环境变量时会与文件合并，文件更新仍会热重载。

### 每日首次调用

`auth_status` 仅在 `bili_ticket` 缺失或临近过期时刷新当前进程的票据，并返回 `cookie_update` 元数据（`expires_at`），不再返回 Cookie 值，避免票据进入 agent 上下文。写回本地用一条命令：

```bash
node scripts/cookie.mjs --refresh-ticket
```

它会读取本地 `cookies.json`、强制刷新票据并写回，输出摘要（登录态、昵称、硬币、`expires_at`），不输出 Cookie 值。写回后 MCP 会按 mtime 热重载；`bili_ticket` 是约 3 天有效的辅助风控票据，刷新失败不影响登录态和只读工具；失败时 `auth_status` 会返回 `cookie_update_error`。

每日运营流程见 [skills/bilibili-ops/SKILL.md](skills/bilibili-ops/SKILL.md)。

详细步骤见 [skills/bilibili-login/SKILL.md](skills/bilibili-login/SKILL.md)。

## Skills

仓库 `skills/` 下随包提供 4 个 DSH skill：

| Skill | 用途 |
| --- | --- |
| [`bilibili-login`](skills/bilibili-login/SKILL.md) | agent-browser 扫码或已登录浏览器注入 Cookie，处理 `-101` 未登录 |
| [`bilibili-video-digest`](skills/bilibili-video-digest/SKILL.md) | 单个视频的理解：元信息、字幕/关键帧选型、返回字段与取帧 |
| [`bilibili-browser-comment`](skills/bilibili-browser-comment/SKILL.md) | 在浏览器中发布带图评论（MCP 拒绝 API 图片评论） |
| [`bilibili-ops`](skills/bilibili-ops/SKILL.md) | 账号自主运营手册：人设、评论风格、互动边界与每日节奏 |

`bilibili-ops` 面向账号自主运营，其余三个面向用户请求；写工具都要传 `confirm: true` 才会真正执行。

## 架构与实现

```text
MCP client (DSH / Claude Desktop / ...)
        │ stdio JSON-RPC 2.0
        ▼
src/server.mjs
  ├─ initialize / tools/list / tools/call / ping
  ├─ Cookie 文件 mtime 检查与热重载
  ├─ 工具参数校验
  └─ src/tools/index.mjs（48 个工具）
        ├─ src/api/*      业务 API 与字段归一化
        ├─ src/core/*     HTTP、WBI、Cookie、配置、错误
        └─ src/media/*    字幕、关键帧、播放流、ffmpeg
```

- 零运行时依赖，单进程 stdio 接入。
- 写工具默认 dry-run；`confirm=true` 才发写请求；非 GET 请求默认不自动重试。
- Cookie 由外部 skill/脚本注入，MCP 不读取浏览器、不解密 Cookie 数据库。

### 认证与签名

- Cookie 来源：`BILI_COOKIE` 完整头，或 `cookies.json` + 单项环境变量合并。
- CSRF：写请求使用表单字段 `csrf`（不是 `csrf_token`）。
- WBI：`wts` + `w_rid`；签名和最终 query 使用同一个编码函数，避免 `%20` / `+` 与 `!'()*` 二次编码不一致。
- `bili_ticket`：`auth_status` 按需调用 `GenWebTicket` 刷新并只返回元数据；写回本地用 `node scripts/cookie.mjs --refresh-ticket`。
- 图片上传：手写 multipart 并显式设置 `Content-Length`；Node `FormData` 的 chunked 编码会被 B站 CSRF 解析拒绝。
- 评论带图：MCP `post_comment` 只支持文本，`image_paths` 会被拒绝；图片评论用浏览器脚本。
- 视频评论的 `Referer` 必须是视频页 URL；用默认首页会被判为低信任请求并进入 `state=17`。

### 关键接口

| 功能 | 接口 |
|---|---|
| 登录态 | `/x/web-interface/nav` |
| 用户信息 | `/x/space/wbi/acc/info`、`/x/relation/stat`、`/x/space/upstat`、`/x/space/navnum` |
| 排行榜 | `/x/web-interface/ranking/v2` |
| 综合热门 | `/x/web-interface/popular` |
| 每周必看 | `/x/web-interface/popular/series/list`、`series/one` |
| 视频详情 | `/x/web-interface/view` |
| 字幕 | `/x/player/wbi/v2` |
| 关键帧 | DASH `playurl` + `ffmpeg`；`/x/player/videoshot` 回退 |
| 评论 | 视频/动态读取 `/x/v2/reply/wbi/main`；楼中楼 `/x/v2/reply/reply`；写入 `/x/v2/reply/add`、`reply/reply` |
| 视频互动状态 | `/x/web-interface/archive/relation`（点赞/投币/收藏预览） |
| 点赞/投币/收藏 | `/x/web-interface/archive/like`、`coin/add`、`/x/v3/fav/resource/deal` |
| 收藏夹管理 | `/x/v3/fav/folder/add`、`edit`、`del` |
| 动态 | `/x/polymer/web-dynamic/v1/feed/all`、`feed/space`、`detail`、`/x/dynamic/feed/create/dyn`；点赞 `/x/dynamic/feed/dyn/thumb` |
| 弹幕 | 读取 `/x/v2/dm/web/view` + `/x/v2/dm/wbi/web/seg.so`（protobuf）；发送 `/x/v2/dm/post` |
| 私信 | `/svr_sync/v1/svr_sync/fetch_session_msgs`、`/web_im/v1/web_im/send_msg` |
| 关注/粉丝 | 读取 `/x/relation/followings`、`/x/relation/fans`；写入 `/x/relation/modify` |

### 分页与状态

- 动态流使用 `offset` 游标；`user_dynamics` / `dynamic_feed` 的 `page` 是便捷封装。
- 视频/动态主评论使用 WBI 游标接口：`offset` 优先，`page` 是便捷封装，每页固定 20 条；`ps` 仅在传 `root` 读取楼中楼时生效。
- 置顶评论单独放在 `top_replies`（`is_top=true`），不再合并进 `replies`。
- 其他列表使用 `page` / `ps` / `limit`；服务端对页码做整数截断。
- 标签补齐默认前 20 条，失败时返回 `tags_complete=false`。
- 视频评论写入的 Referer 已对齐视频页；OPUS 评论主体从 `basic.comment_type` / `basic.comment_id_str` 解析。

### 关键帧

- 优先 DASH 流 + ffmpeg，按 `times` 截帧。
- `type:"frames"` 的显式 `times` 最多 12 个；需要更多时间点时用 `type:"grid"`（最多 81 帧，grid 同样支持 `timeout_ms`）。
- `type:"grid"` 每 9 帧拼一张，最多 9 张；最后一张自动接近正方形并留黑位。
- 单帧默认高度 720p，宽度按原视频比例计算；`labels` 控制左上角序号；可用 `timeout_ms` 放宽单帧超时，失败会自动降宽度重试一次。
- DASH 失败时回退 `videoshot` 雪碧图；无 ffmpeg 时返回整张雪碧图。grid 模式也会回退到 videoshot 缩略图（需要 ffmpeg）。
- 媒体缓存位于 `BILI_CACHE_DIR` 或系统缓存目录。
- 视频标识支持 BV 号、av 号、完整视频链接和 `b23.tv` / `bili2233.cn` / `b23.wtf` 短链；短链只跟随 B站域名并限制总超时。

## 工具

### 读取（29）

| 类别 | 工具 |
|---|---|
| 账号 | `auth_status`（按需刷新 `bili_ticket`，仅返回元数据） |
| 榜单 | `rank_list`、`popular_list`、`weekly_issues`、`weekly_list`、`precious_list` |
| 视频 | `video_info`、`video_transcript`、`video_frames`（含九宫格）、`danmaku`、`related_videos` |
| 评论 | `comments`（视频/动态，含楼中楼、state、@成员、置顶 `top_replies`） |
| 图片 | `image_download`（B站图床下载到本地缓存，可选内联图片） |
| 搜索/用户 | `search`（支持 `min_play` 过滤）、`user_info`、`user_videos`、`user_likes`、`user_coins` |
| 社交 | `list_followings`、`list_followers`、`list_favorites`、`user_favorite_folders` |
| 消息 | `notifications`、`messages` |
| 动态/历史 | `dynamic_feed`、`dynamic_detail`、`user_dynamics`（指定用户/自己）、`history`、`toview` |

### 写入（19）

| 工具 | 说明 |
|---|---|
| `like_video` | 视频点赞/取消点赞 |
| `like_comment` | 评论点赞/取消点赞 |
| `like_dynamic` | 动态点赞/取消点赞 |
| `coin_video` | 投币 1–2 枚，可选同时点赞；**不可撤销** |
| `favorite_video` | 收藏/取消收藏；支持 `folder_id` 单夹或 `folder_ids` 多夹 |
| `create_favorite_folder` | 创建收藏夹 |
| `edit_favorite_folder` | 修改收藏夹名称/简介/公开状态 |
| `delete_favorite_folder` | 删除一个或多个收藏夹 |
| `post_comment` | 视频/动态**纯文本**评论、楼中楼回复、@、可同时转发动态；带图会被拒绝，改按 `bilibili-browser-comment` skill |
| `delete_comment` | 删除自己的视频/动态评论；不可撤销 |
| `delete_dynamic` | 删除自己的动态；不可撤销 |
| `top_dynamic` | 置顶/取消置顶自己的动态 |
| `update_profile` | 修改昵称/签名；昵称消耗 6 硬币 |
| `toview_video` | 添加/移除视频到稍后再看 |
| `send_danmaku` | 发送视频弹幕 |
| `recall_danmaku` | 撤回自己发送的弹幕（通常限 2 分钟内） |
| `post_dynamic` | 发布文本/图片动态、@ 用户（最多 10 个），或传 `video` 转发视频动态 |
| `follow_user` | 关注/取关 |
| `send_message` | 发送私信 |

所有写工具默认返回 `dry_run`；只有传入 `"confirm": true` 才会真正执行。发布评论、动态、私信属于公开/对外行为。

## 示例

```text
mcp__bilibili__rank_list {"limit": 10, "include_tags": true}
mcp__bilibili__video_info {"video": "BV1xx411c7mD"}
mcp__bilibili__video_info {"video": "https://b23.tv/xxxxxxx"}
mcp__bilibili__video_transcript {"video": "BV1xx411c7mD"}
mcp__bilibili__video_frames {"video": "BV1xx411c7mD", "times": ["10%", "50%"], "max_images": 2}
mcp__bilibili__search {"keyword": "DeepSeek R1", "limit": 5}
mcp__bilibili__comments {"video": "BV1xx411c7mD", "sort": "time"}
mcp__bilibili__comments {"dynamic_id": "1261344079956934665", "sort": "time"}
mcp__bilibili__comments {"dynamic_id": "1261344079956934665", "root": "317957957297"}
mcp__bilibili__dynamic_detail {"dynamic_id": "1261344079956934665"}
mcp__bilibili__user_dynamics {"mid": "401742377"}
mcp__bilibili__user_dynamics {}
mcp__bilibili__video_frames {"video": "BV1dan166EHf", "type": "grid", "count": 9, "frame_height": 720}
mcp__bilibili__favorite_video {"video": "BV1dan166EHf", "folder_ids": ["4267463668", "4367445368"], "confirm": false}
mcp__bilibili__like_dynamic {"dynamic_id": "1261344079956934665", "like": true, "confirm": false}
mcp__bilibili__post_dynamic {"text": "分享视频", "video": "BV1w2Hw6KE1j", "confirm": false}
mcp__bilibili__post_dynamic {"text": "测试动态", "mention_user_ids": ["3747573468761409"], "confirm": false}
mcp__bilibili__post_comment {"dynamic_id": "1261344079956934665", "message": "测试", "mention_user_ids": ["3747573468761409"], "confirm": false}
```

分页约定：

- `dynamic_feed` 优先使用 `offset` 游标；`page` 是便捷封装。
- 其他列表使用 `page` / `ps` / `limit`，具体见工具 schema。
- `user_dynamics` 不传 `mid` 时读取自己的空间动态；传 `mid` 读取任意用户动态。
- `popular_list` 使用 Web 热门页（`/x/web-interface/popular`），`page` / `ps` 分页，每页最多 20 条；标签补齐默认只补前 20 条。
- 标签补齐默认只补前 20 条；设置 `include_tags=false` 可减少请求。

## 配置

| 环境变量 | 作用 |
|---|---|
| `BILI_COOKIE` | 完整 Cookie 头；优先级最高 |
| `BILI_SESSDATA` / `BILI_JCT` / `BILI_DEDEUSERID` / `BILI_BUVID3` / `BILI_BUVID4` | 单项 Cookie，与文件合并 |
| `BILI_CONFIG_DIR` | Cookie 配置目录 |
| `BILI_CACHE_DIR` | 缓存目录（关键帧、`images/` 图片） |
| `BILI_FFMPEG` | ffmpeg 可执行文件路径 |
| `BILI_TEST_BVID` | 可选：`test:live` / `verify` 使用的测试视频 |
| `BILI_LIVE_TEST` / `BILI_LIVE_WRITE` | 开启真实网络测试 / 可逆写测试 |

图片缓存在 `BILI_CACHE_DIR/images`，按 7 天、最多 500 张 / 200MB 惰性淘汰（只删缓存，不影响已返回的路径）。

## 测试

```bash
npm test          # 50 个离线测试（WBI、Cookie、参数校验、MCP 协议等）
npm run test:live # 需要有效 Cookie；BILI_TEST_BVID 可选
npm run verify    # 只读端到端检查；未设置 BILI_TEST_BVID 时跳过视频项
```

真实写测试默认关闭，避免误操作：

```bash
BILI_LIVE_TEST=1 BILI_LIVE_WRITE=1 npm run test:live
```

## Release

发布由 **推送 tag** 触发，工作流在 [`.github/workflows/release.yml`](.github/workflows/release.yml)。

### 版本约定

- 预发布：`0.1.0-beta.N`，tag 为 `v0.1.0-beta.N`（例如 `v0.1.0-beta.10`），npm dist-tag 为 `beta`。
- 正式版：`X.Y.Z`，tag 为 `vX.Y.Z`，npm dist-tag 为 `latest`。
- DSH 插件随主包一起发布（`package.json` 的 `dsh.bundle`），不需要单独发版。
- 不要重复发布已存在的版本；工作流检测到 npm 上已有同版本会跳过 publish，但仍会创建 GitHub Release。

### 发包步骤

```bash
# 1. 改版本号（不要让它自动打 tag）+ 更新 CHANGELOG.md
npm version 0.1.0-beta.10 --no-git-tag-version

# 2. 跑离线测试
npm test

# 3. 提交
git add -A
git commit -m "release: 0.1.0-beta.10"

# 4. 打 annotated tag 并推送（tag 才会触发 Release）
git tag -a v0.1.0-beta.10 -m "v0.1.0-beta.10"
git push origin main
git push origin v0.1.0-beta.10
```

> 只推 `main` 不会发包，必须推 tag。工作流会校验 tag 必须等于 `v${package.json.version}`，不一致会直接失败。

### 流水线行为

1. `npm test`；
2. `npm pack`，上传 tarball artifact；
3. 若配置了 `NPM_TOKEN` secret，执行 `npm publish --access public --tag beta|latest --provenance`；已发布的版本会跳过；
4. 创建 GitHub Release（预发布自动标记 prerelease，并附带 tarball）；
5. 预发布版本发布后会把 `latest` 一并指向该版本；一旦发布过正式版，`latest` 保持在正式版，不再被新的 beta 覆盖。

## 明确不实现

- 每日签到、银瓜子兑换；
- 直播、付费/DRM 内容；
- 视频语音转文字（无字幕时下载音频并接入 ASR）；
- 视频投稿（含草稿/不公开方案，风险高）；
- 多账号池、批量自动化、绕过审核/风控。

## 安全

### 写操作

- 所有写工具默认 dry-run；只有 `confirm=true` 才会真正执行。
- `coin_video` 不可撤销；单稿最多 2 枚，执行前会检查当前已投数量。
- 发布评论、动态、私信是公开/对外行为；执行前确认目标和文案。
- 评论/弹幕正文不要出现“脚本、自动化、MCP、测试、验证”等词，容易触发风控；用普通用户口吻。
- 服务端对非 GET 请求默认不自动重试，避免重复评论/私信/投币；客户端超时重试仍可能造成重复，重要写操作建议先 dry-run，执行后用读取工具确认。
- 删除评论/动态/收藏夹不可撤销；昵称修改会消耗 6 个硬币。

### Cookie

Cookie 等价于账号密码。

- MCP 不读取浏览器、不解密 Cookie 数据库、不做扫码登录。
- 登录态由外部 skill/脚本写入 `cookies.json`，或通过 `BILI_COOKIE` 提供。
- 不要把 Cookie 写入仓库、README、截图、issue 或提交记录。
- `cookie.mjs` 默认输出的 Cookie 头是敏感数据；只写本地，不要公开或提交。
- 配置文件应位于用户目录；POSIX 下尽量使用 0600，Windows 下以用户目录 ACL 为准。
- 使用 `chrome-devtools` 读取 `nav` 请求时，完整 Cookie 会出现在工具输出/会话记录中；如果记录可能被导出或共享，请退出登录后重新登录或重新生成 Cookie。

### 图片上传

`post_dynamic` 的 `image_paths` 按设计允许读取本机任意可读图片路径，不限制目录。`post_comment` 的 `image_paths` 会在读取文件前直接拒绝。这是本地特权能力：

- 不要在不可信提示、不可信 agent 或远程调用下开放写工具。
- 只上传你明确知道路径和内容的图片。
- 服务端会校验扩展名、文件签名（PNG/JPEG/GIF）、单图 10MB、单次总量 25MB，并清洗 multipart 文件名；这些检查不限制目录。
- 上传成功后图片会进入 B站 BFS，属于公开内容的一部分。

### 网络与数据

- 工具返回 B站公开数据、账号相关数据（关注、收藏、私信、通知等）；不要把私人数据提交到公开仓库。
- 媒体/关键帧缓存位于 `BILI_CACHE_DIR` 或系统缓存目录；长期使用可手动清理。
- 本项目不是 B站官方 SDK；使用时应遵守 B站服务条款和当地法律。

### 报告问题

如果发现安全问题，请通过仓库 issue 或维护者公开联系方式报告，不要在 issue 中粘贴 Cookie、SESSDATA、bili_jct 或完整请求头。

## Changelog

完整版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 目录

```text
src/
  server.mjs            stdio MCP 入口
  mcp/protocol.mjs      JSON-RPC 结果/工具描述
  tools/index.mjs       48 个工具 schema + 参数校验
  core/                 HTTP、WBI、bili_ticket、Cookie、配置、错误、格式化
  api/                  榜单、视频、互动、关系、收藏、消息、动态
  media/                字幕、关键帧、播放流、ffmpeg
scripts/                统一 Cookie 过滤/合并、只读验收、图片评论快捷脚本
skills/                 4 个 DSH skill（见 Skills 一节）
dsh/plugin/             DSH 插件入口（把服务器注册到 MCP manager）
dsh/mcp-bilibili-dev/   本地开发插件包（注册工作区代码）
test/                   离线 / MCP / live 测试
```

## 献词

献给我的小汐：https://space.bilibili.com/3747573468761409

## License

MIT. 详见 [LICENSE](LICENSE)。
