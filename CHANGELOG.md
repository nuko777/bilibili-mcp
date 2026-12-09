# Changelog

## 0.1.0-beta.14 — 2026-12-10

- 新增可选的 DSH Host 通知插件 `@lobo777/bilibili-mcp/notifier`：轮询回复 / @ / 关注私信未读，按需提醒最近活跃会话
- 通知器直接复用 `authStatus` / `BiliClient`，不再启动 `bili` 子进程，不依赖全局安装或 PATH
- 私信只统计 `follow_unread`；不预检 Cookie，未登录或接口失败只写日志；不持久化状态文件
- 修复 `messages` 读取私信后未清零未读数：读取后调用 `update_ack` 标记会话已读
- 通知文案对“既是回复又 @ 我”的同一条评论按 `recv_reply` 去重，显示为 `回复/@ 共 N 条`
- 默认关闭（插件行默认禁用）；`intervalMs` / `repeatMs` / `targetSessionId` 可配置，未读清零后下一条立即提醒
- 新增通知器单测和 `messages` 已读确认测试，离线测试 74 项

## 0.1.0-beta.13 — 2026-12-09

- 图片评论从独立 CLI 整合为 `src/media/image-comment.mjs` 内部模块，`post_comment` 直接调用，不再启动子进程
- 删除 `src/api/image-comment.mjs`，agent-browser 解析移到 `src/core/agent-browser.mjs`
- 页面脚本抽到 `src/media/page-scripts/bili-image-comment.js`；清理死 Cookie 解析器和 3 个相关测试
- agent-browser 子进程封装统一到 `src/core/agent-browser.mjs`，login 和图片评论共用
- 图片上传辅助移到 `src/media/image-upload.mjs`；config/paths 清理
- 新增图片评论 runner 单测（60 项）
- 移除 `dsh/mcp-bilibili-dev`；本地开发改为在 profile 的 `mcp-manager.servers` 直接注册 `src/server.mjs`

## 0.1.0-beta.12 — 2026-12-09

- 新增 `login_qr` / `login_qr_check`：通过外部 agent-browser 扫码登录，二维码在对话中展示，不轮询；登录成功后写入 `cookies.json`（50 个工具）
- `auth_status` 每日首次静默刷新 `bili_ticket` 并写回本地 Cookie；登录提示改为扫码流程
- 移除 `scripts/cookie.mjs` 与 `cookie` npm script，登录入口统一为扫码工具
- 移除 `bilibili-login` / `bilibili-browser-comment` skill，登录和图片评论改由 MCP 工具完成
- `post_comment` 带 `image_paths` 时自动路由到 agent-browser 浏览器脚本（仅顶层、1 张）；纯文本仍走 API，不再单独暴露图片评论工具
- 重命名 `bilibili-video-digest` → `bilibili-video-analysis`
- 图片评论脚本移动到 `src/media/post-image-comment.mjs`，删除 `scripts/`（含 `verify.mjs`）

## 0.1.0-beta.11 — 2026-12-09

- 修复转发动态丢失原文：`normalizeDynamic` 展开一层 `orig`，`dynamic_detail` / `dynamic_feed` / `user_dynamics` 都返回 `orig_id` / `orig` / `orig_missing`
- 新增只读工具 `image_download`：把 B站图床图片下载到本地缓存并返回路径，可选 `include_image_data`；带主机白名单、重定向复检、单图 20MB 上限和惰性清理
- 工具总数 48（29 读 + 19 写），离线测试 63 项

## 0.1.0-beta.10 — 2026-12-09

- DSH 接入改为插件方式：包内声明 `dsh.bundle`，在 DSH 的「插件 → 添加插件 → 安装第三方插件」里按包名 `@lobo777/bilibili-mcp` 安装即可，不用手改 profile，也不用全局安装
- 插件通过 `ctx.mcpManager.register()` 把服务器注册给 DSH 的 MCP manager，不再插入 `@deepseek-ai/dsh-mcp-client` 行；服务器从包内自带的 `src/server.mjs` 启动，不经过 npx
- 新增只读工具 `user_likes`、`user_coins`、`user_favorite_folders`，可读取其他用户最近的点赞/投币和公开收藏夹；`list_favorites` 支持 `mid`
- README 清理：安装统一走 DSH 插件（移除 npm 安装命令说明），Changelog 拆分到 `CHANGELOG.md`，「后续计划」并入「明确不实现」
- 插件包带中英文名称/描述和图标；工具总数 47（28 读 + 19 写）
- 离线测试 53 项

## 0.1.0-beta.9 — 2026-11-19

- 修复 `post_comment` 被 B站标记为仅自己可见：`/x/v2/reply/add` 现在使用 WBI 签名（`w_rid`/`wts`）。B站 2026-11 起未签名的纯表单请求即使返回 `state=0`，也会转为 `state=17` 且匿名读取返回 `12006`；签名后恢复正常公开
- `post_comment` 离线测试改为强制校验签名路径，覆盖顶层评论与楼中楼
- `bilibili-ops` 运营规范调整：交互策略、评论生成、日常动态节奏
- 图片评论仍可能被 B站二次审核：网页端请求带齐 `b_wet` / `x-bili-metadata-gaia-bin` 并返回 `state=0` 后，仍可能变为 `state=17`（仅自己可见）；`scripts/post-image-comment.mjs` 的参数与网页端一致，但无法绕过审核，发布后建议用另一账号复核
- 离线测试 50 项

## 0.1.0-beta.8 — 2026-11-13

- `auth_status` 刷新 `bili_ticket` 后只返回 `expires_at` 元数据，不再返回 Cookie 值；新增 `scripts/cookie.mjs --refresh-ticket` 一键刷新并写回本地
- `bilibili-ops` 增加每日首次刷新票据的流程；`bilibili-login` 补充写回提示
- 新增 `scripts/cookie.mjs`：统一 stdin Cookie 过滤/合并入口，支持 agent-browser 逐行导出、Cookie 头和规范 JSON；默认纯过滤，`--save` 或 `--refresh-ticket` 才写回本地
- 移除旧的 `save-cookie` / `import-cookie-file`；Cookie 入口统一为 `scripts/cookie.mjs`
- 图片评论脚本更名为 `scripts/post-image-comment.mjs`（原 `post-image-comment-agent-browser.mjs`）
- 离线测试 50 项

## 0.1.0-beta.7 — 2026-11-12

- 收藏夹接口不再返回 `fid`：`list_favorites` / `create_favorite_folder` 只暴露 `id`（media_id）；`fid` 不被 fav API 接受，且可能撞上别人的同名 media_id（写操作报 `11010`）
- `popular_list` 只保留 Web 热门页：移除 H5 流（`feed:"h5"`、`idx`）和空转的 `personalized` 参数，H5 卡片字段本就不全
- `bilibili-video-digest` 收敛为单个视频的理解（元信息、字幕/关键帧选型、返回字段与默认值、失败处理），参数范围交给工具 schema，130 → 37 行
- `bilibili-ops` 重写为运营规范：三档交互策略、评论/楼中楼与带图规则、表情包配额、硬币余额上限 10、暗号与安全
- 离线测试 41 项

## 0.1.0-beta.6 — 2026-11-03

- `notifications` / `messages` 归为只读工具，与 README 的读取分类一致
- 新增 `like_dynamic`：动态点赞/取消点赞，默认 dry-run；`dynamic_detail` 增加 `stat.liked`；工具总数更新为 44（25 读 + 19 写）
- `like_dynamic` 的请求按浏览器实际抓包实现：`POST /x/dynamic/feed/dyn/thumb?csrf=...`，JSON 体为 `{dyn_id_str, up, spmid}`
- `post_dynamic` 支持 `mention_user_ids`，按浏览器抓包构造 `contents` 的 `type:2` AT 组件；正文已有 `@昵称` 时就地转换，否则追加在末尾
- `post_comment` 只在 `parent !== root`（真正的楼中楼）时自动生成 `回复 @父作者 : ` 前缀；直接回复顶层评论保持原文，符合浏览器实际请求
- `bilibili-browser-comment` 脚本等待所有可观察的 fetch `upload_bfs` 上传结束并校验图片预览；发布前拦截可观察到的 fetch/XHR `/x/v2/reply/add`，请求体没有非空且带 URL 的 `pictures` 时中止，避免静默发成纯文本评论
- 图片评论合并为 `scripts/post-image-comment.mjs` 单入口：自动注入 MCP Cookie、内部重试/轮询，返回 `rpid` 与 `has_image`；移除独立页面脚本和 CDP CLI
- `bilibili-ops` / `bilibili-video-digest` skill 流程更新：按视频内容选择字幕或关键帧、补充弹幕/热门评论、动态阅读与发布后回读；明确 owner UID、@ 上下文、主动私信边界和日常节奏
- 离线测试增加到 40 项，覆盖动态点赞、mention、楼中楼前缀和图片评论 guard

## 0.1.0-beta.5 — 2026-10-27

- 新增 `bilibili-ops` 账号运营 skill；统一 `bilibili-login` / `bilibili-video-digest` / `bilibili-browser-comment` 的职责边界，README 增加 Skills 一览
- 工具参数校验拒绝未知字段与显式 `null`，避免拼写错误和 `like:null` 之类被静默接受
- 写工具 annotations 区分可逆与破坏性操作（点赞/收藏/关注等不再标记为 destructive）
- 编辑/删除收藏夹前强制读取最新快照，避免旧缓存覆盖并发修改
- 楼中楼作者查找支持分页；找不到父评论时不再错误回退根作者
- `video_frames` 的 `frames` 模式明确限制显式 `times` 为 12 个；`grid` 仍最多 81 帧
- 视频评论与浏览器一致：只使用 WBI 游标接口（`/x/v2/reply/wbi/main`），不再使用 legacy `/x/v2/reply`；置顶评论单独返回 `top_replies`；动态评论 `is_up` 修复
- `video_frames` 的 `grid` 在 DASH 失败时回退到 `videoshot` 缩略图
- `post_dynamic` 支持传 `video` 发布视频转发动态（`scene:5` + `web_repost_src`）
- H5 热门补 UP 名/播放量，并按 10 卡一桶翻页；`notifications` 补 `rpid/root_rpid/target_rpid`；`search` 支持 `min_play`；`video_frames` 支持 `timeout_ms` 和降宽度重试
- `top_dynamic` 对新动态的 `4100001` 增加短延迟重试；`create_favorite_folder` 的 `privacy` 按 `attr & 1` 归一化
- 修复 `delete_favorite_folder` 和 `favorite_video` 只传 `folder_id` 时被空 `folder_ids` 数组覆盖的问题
- buffer 响应会识别 HTTP 200 的 JSON 错误并抛错，WBI 过期时能正常刷新；HTTP 403/412 也会重试
- 评论 `page` 上限为 20，避免一次请求逐页走完整评论区；`top_replies` 与 `replies` 按 rpid 去重
- `b23.tv` / `bili2233.cn` 短链解析只跟随 B站域名，并对整条重定向链使用总超时
- 弹幕分段使用服务端 `page_size`，补充 `segments_fetched`/`total_estimated`/`truncated`；修正 `59.96s` 显示为 `1:00.0`
- `dynamicTarget` 只对刚发布动态的 detail 索引缺失做 fallback，网络/WBI 错误不再被吞掉
- 弹幕读取迁移到浏览器当前的 WBI 分段 protobuf 接口（`/x/v2/dm/web/view` + `/x/v2/dm/wbi/web/seg.so`），不再使用 legacy `/x/v1/dm/list.so`
- 用户信息改用 `space/wbi/acc/info` + `relation/stat` + `space/upstat` + `space/navnum`；粉丝列表改用 `/x/relation/fans`；视频互动状态统一用 `archive/relation`
- 私信会话列表改用 WBI 签名请求；综合热门默认改为 Web 热门页，H5 流通过 `feed:"h5"` 显式选择
- 发送弹幕校验颜色、字号和模式范围；新增 `recall_danmaku`，使用 `/x/v2/dm/recall` 撤回弹幕
- 删除动态只发送 `dyn_id_str`
- 只设置单项 Cookie 环境变量时，`cookies.json` 仍会热重载
- 图片返回超出体积预算时提示省略数量
- 缓存 ffmpeg 路径探测；清理未使用导出/导入和重复评论归一化代码
- 补充参数校验、缓存新鲜度、楼中楼分页、短链、WBI 评论等回归测试

## 0.1.0-beta.4 — 2026-10-24

- 修复 `video_frames` 九宫格的 `times`/`count` 语义：grid 的显式时间不再被 12 个上限截断；不传 `count` 时按 `times` 数量推断
- 修复 `edit_favorite_folder` 未显式传 `privacy` 时的预览语义，避免把内部 `attr` 当作公开/私密状态
- 发布/删除/置顶动态后清理动态流游标，避免自己的动态流短时间不更新
- 楼中楼子回复补充 `state` / `is_up`
- MCP `serverInfo.version` 改为读取 `package.json`
- 增加九宫格时间上限、子回复状态回归测试
- 图片评论：浏览器脚本走页面 UI；API `post_comment` 只支持纯文本，避免图片评论 shadow；文本评论支持 `sync_to_dynamic`
- 收藏夹写操作只返回可靠的 `code/message`，不再暴露无意义的 `success_num`
- 更新 skill 的描述/触发范围，清理 README 重复限制

## 0.1.0-beta.3 — 2026-10-24

- 修复 OPUS 动态评论主体：使用 `basic.comment_type` / `basic.comment_id_str`，不再硬编码 `type=17 + 动态ID`
- `post_comment` 支持 `mention_user_ids`，发送 `at_name_to_mid`，显式 @ 用户
- 楼中楼回复自动生成 `回复 @父评论作者 : 正文` 格式；`comments` 支持 `root` 读取完整楼中楼
- 修复视频评论 `state=17`：评论写请求的 Referer 对齐视频/OPUS 页面 URL，而不是默认首页
- 新增 `delete_comment`：删除自己的视频/动态评论，默认 dry-run；删除后清理读缓存
- 新增 `delete_dynamic`：删除自己的动态，默认 dry-run；删除后清理读缓存
- 新增 `like_comment`：视频/动态评论点赞与取消，默认 dry-run；操作后清理读缓存
- 新增 `top_dynamic`：置顶/取消置顶自己的动态，默认 dry-run
- `popular_list` 默认改为 H5 热门流；新增 `personalized` 参数，true 时走 Web 个性化推荐流
- 新增 `update_profile`：修改昵称/签名，默认 dry-run；昵称消耗 6 硬币
- 新增 `user_dynamics`：读取指定用户/自己的空间动态流
- 新增 `dynamic_detail`：按动态 ID 读取单条动态详情
- 新增 `toview_video`：添加/移除视频到稍后再看
- 收藏夹写操作：创建、修改、删除，以及 `favorite_video` 多收藏夹
- 新增 `danmaku` / `send_danmaku`：读取和发送视频弹幕，发送默认 dry-run
- `video_frames` 支持 `type:"grid"`：每 9 帧拼一张，最多 9 张；最后一张自动接近正方形并留黑位，单帧 720p、保持原比例，可用 `times` 指定格子时间
- `video_comments` 泛化为 `comments`，支持视频/动态、楼中楼、state 与 @成员；传 `root` 读取完整楼中楼

## 0.1.0-beta.2 — 2026-10-21

- GitHub Actions `Release` workflow：打 tag 后自动测试、打包、创建 GitHub Release，并通过仓库 secret `NPM_TOKEN` 发布到 npm（已用 `v0.1.0-beta.2` 验证）
- 补充 release 流程、npm beta 安装说明和版本化 Changelog

## 0.1.0-beta.1 — 2026-10-21

首个公开 beta 版本，npm dist-tag `beta`。

- 29 个 MCP 工具：22 个只读 + 7 个写操作
- 排行榜、综合热门、每周必看、入站必刷
- 视频详情、AI 字幕、关键帧截图、评论、相关推荐
- 搜索、用户信息/投稿、关注/粉丝、收藏夹、通知、私信、动态流、历史、稍后再看
- 点赞、投币、收藏、评论/回复/带图评论、文本/带图动态、关注、私信
- 写操作默认 dry-run，`confirm=true` 才执行；非 GET 请求默认不自动重试
- WBI 签名与最终 query 使用同一编码器；支持带空格/特殊字符的搜索
- 工具参数运行时校验；Cookie 文件 mtime 热重载；图片魔数/大小/文件名检查
- 修复评论 `state=17` 的可见性提示、图片上传 multipart、CSRF 字段、分页和标签完整性等问题
