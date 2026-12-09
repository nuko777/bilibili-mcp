---
name: bilibili-video-digest
description: 用 bilibili MCP 工具理解单个 B 站视频：读元信息、字幕和关键帧，按内容类型决定看字幕还是看画面。
whenToUse: 当用户要求“看/理解/评价某个 B 站视频”“读字幕”“截画面/九宫格/取某一帧截图”时。
---

# B站视频理解

工具前缀 `mcp__bilibili__*`；登录态问题交给 `bilibili-login`。

## 1. 元信息

`video_info` 返回标题、UP 主、时长、cid、分P、标签和 `subtitle_languages`。分P 传 `page`；BV 号、av 号、完整链接、`b23.tv` 短链都能直接传。

## 2. 选主证据

| 内容类型 | 优先 | 做法 |
| --- | --- | --- |
| 知识讲解、口播、访谈、课程、测评、纪录片解说 | 字幕 | 字幕有效（语言对得上、能读通、不是空壳或错位 ASR）就以字幕为准，按 `segments` 的 `from`/`to` 引时间点；无效再转画面 |
| 二创、鬼畜、MAD/AMV、舞蹈、歌曲、MV、动画、手书、纯剪辑 | 画面帧 | 以 `video_frames` 为主；用 `type:"grid"` 一次看多帧，歌舞和剧情向要覆盖副歌、高潮段；字幕只用来对歌词、台词 |
| 混合型（剧情+解说、科技评测带实拍） | 字幕 + 画面 | 字幕拿信息，帧拿产品细节和名场面，两边互相印证 |

字幕不是有就用：没字幕、只有外语、ASR 明显错乱、台词占比很小时，转 `video_frames`，别硬编。字幕优先也抽 1–2 帧核对画面；画面优先也别跳过字幕，歌词、台词、字幕卡常是关键信息。

## 3. 返回值与默认值

参数以工具描述为准，这里只补描述里没有的：

- `video_transcript`：有字幕时返回 `text`、`segments`（`from`/`to`/`content`）、`available`、`char_count`；无字幕时 `has_subtitle: false`、`text: ''`、`segments: []` 并带 `hint`（此时没有 `char_count`）。
- `video_frames`：不传 `count` 时，`frames` 取 15%/50%/85% 三帧，`grid` 取 9 帧；`frames` 每项含 `time`/`file`；`grid` 返回若干拼图（每张含 `file`、`from`/`to` 单元格范围），结果另带 `times` 列表。
- `max_images` 默认 3，不随 `count` 增加；要更多就显式传（最多 9）。只取某一秒的单帧：`times: ["12:34"]` + `max_images: 1`。

## 4. 失败处理

- 无字幕或字幕无效 → 改 `video_frames`；只能靠画面时说明信息缺口。
- 抽帧失败 → 检查 ffmpeg，或依赖 `videoshot` 回退；两者都失败再退回字幕。
- 鉴权或风控错误 → 按 `bilibili-login` 处理。
