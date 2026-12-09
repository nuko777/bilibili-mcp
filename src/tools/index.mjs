import { authStatus } from '../api/account.mjs';
import { startQrLogin, checkQrLogin } from '../api/login.mjs';
import { postImageComment } from '../api/image-comment.mjs';
import { readStoredCookies, writeStoredCookies } from '../core/config.mjs';
import { sanitizeCookieMap } from '../core/cookie-input.mjs';
import { preciousList, popularList, rankList, weeklyIssues, weeklyList } from '../api/rankings.mjs';
import {
  relatedVideos,
  search,
  toviewList,
  userCoinedVideos,
  userInfo,
  userLikedVideos,
  userVideos,
  videoInfo,
  watchHistory,
} from '../api/videos.mjs';
import { getTranscript } from '../media/subtitles.mjs';
import { framesAsImages, imageFile, videoFrames } from '../media/frames.mjs';
import { downloadImages } from '../media/images.mjs';
import { listFavorites, listPublicFavoriteFolders } from '../api/favorites.mjs';
import { listFollowers, listFollowings } from '../api/relations.mjs';
import {
  atNotifications,
  likeNotifications,
  replyNotifications,
  unreadNotifications,
} from '../api/notifications.mjs';
import { fetchSessionMessages, listSessions } from '../api/messages.mjs';
import { dynamicDetail, dynamicFeed, userDynamics } from '../api/dynamics.mjs';
import { listComments } from '../api/comments.mjs';
import { listDanmaku } from '../api/danmaku.mjs';
import { BiliError } from '../core/errors.mjs';
import {
  coinVideo,
  createFavoriteFolder,
  deleteComment,
  deleteDynamic,
  deleteFavoriteFolder,
  editFavoriteFolder,
  favoriteVideo,
  followUser,
  likeComment,
  likeDynamic,
  likeVideo,
  postComment,
  postDynamic,
  recallDanmaku,
  sendDanmaku,
  sendMessage,
  topDynamic,
  toviewVideo,
  updateProfile,
} from '../api/actions.mjs';

const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description, extra = {}) => ({ type: 'number', multipleOf: 1, description, ...extra });
const bool = (description, extra = {}) => ({ type: 'boolean', description, ...extra });
const arr = (description, extra = {}) => ({ type: 'array', description, ...extra });

function schema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

function readOnly() {
  return { readOnlyHint: true, openWorldHint: true };
}

function write({ destructive = false, idempotent = false } = {}) {
  return {
    readOnlyHint: false,
    destructiveHint: destructive,
    idempotentHint: idempotent,
    openWorldHint: true,
  };
}

const videoRef = str(
  '视频标识：BV 号、av 号、视频链接或 b23.tv 短链，例如 BV1xx411c7mD / https://www.bilibili.com/video/BV... / https://b23.tv/...',
);

export const tools = [
  {
    name: 'auth_status',
    title: 'B站登录态与账号状态',
    description:
      '读取当前 B 站登录态、昵称、UID、硬币、等级、未读通知/私信数。每日首次调用会刷新 bili_ticket 并静默写回本地 cookies.json；之后只返回元数据，不返回 Cookie 值。未登录时先用 login_qr 扫码。',
    annotations: readOnly(),
    inputSchema: schema({}),
    handler: async (_args, ctx) => {
      const stored = await readStoredCookies().catch(() => null);
      const today = new Date().toDateString();
      const savedToday = stored?.savedAt ? new Date(stored.savedAt).toDateString() === today : false;
      const status = await authStatus(ctx.client, { forceTicketRefresh: !savedToday });
      if (status.is_login && status.cookie_update && !process.env.BILI_COOKIE?.trim()) {
        try {
          const { cookies } = sanitizeCookieMap(ctx.client.cookies);
          await writeStoredCookies(cookies, 'auth-status');
        } catch {
          // 静默写回失败不影响登录态查询；下次调用会再试。
        }
      }
      return status;
    },
  },
  {
    name: 'login_qr',
    title: '扫码登录（获取二维码）',
    description:
      '打开 B站扫码登录页并返回二维码图片。agent-browser 是外部依赖，需先安装或设置 AGENT_BROWSER_BIN；本工具只调用它。不轮询：扫码后等用户回复，再调用 login_qr_check。',
    annotations: readOnly(),
    inputSchema: schema({}),
    handler: async () => startQrLogin(),
  },
  {
    name: 'login_qr_check',
    title: '扫码登录（检查结果）',
    description:
      '检查扫码登录是否完成；已登录则把 Cookie 写入本地 cookies.json 并关闭浏览器，未登录则保留页面等待再次检查。不轮询。',
    annotations: readOnly(),
    inputSchema: schema({}),
    handler: async () => checkQrLogin(),
  },
  {
    name: 'rank_list',
    title: 'B站排行榜',
    description:
      '获取 B 站排行榜（对应 /v/popular/rank/all）。返回标题、BV 号、链接、UP 主、分区、统计与标签。标签需逐条补齐，默认只补前 20 条。',
    annotations: readOnly(),
    inputSchema: schema({
      rid: num('分区 ID；0 为全站', { default: 0, minimum: 0 }),
      type: str('榜单类型', { enum: ['all', 'origin', 'rookie'], default: 'all' }),
      limit: num('返回条数 1-100', { default: 20, minimum: 1, maximum: 100 }),
      include_tags: bool('是否补齐标签（默认 true）', { default: true }),
      tag_limit: num('最多为多少条视频补齐标签', { default: 20, minimum: 0, maximum: 50 }),
    }),
    handler: async (args, ctx) =>
      rankList(ctx.client, {
        rid: args.rid ?? 0,
        type: args.type || 'all',
        limit: args.limit ?? 20,
        includeTags: args.include_tags !== false,
        tagLimit: args.tag_limit ?? 20,
      }),
  },
  {
    name: 'popular_list',
    title: 'B站综合热门',
    description:
      '获取 B 站综合热门（Web 热门页接口 /x/web-interface/popular，支持 page/ps 分页与标签补齐）。',
    annotations: readOnly(),
    inputSchema: schema({
      page: num('页码，从 1 开始', { default: 1, minimum: 1 }),
      ps: num('每页数量 1-20', { default: 20, minimum: 1, maximum: 20 }),
      limit: num('本次返回条数（可选）', { minimum: 1, maximum: 20 }),
      include_tags: bool('是否补齐标签（默认 true）', { default: true }),
      tag_limit: num('最多补标签条数', { default: 20, minimum: 0, maximum: 50 }),
    }),
    handler: async (args, ctx) =>
      popularList(ctx.client, {
        page: args.page ?? 1,
        ps: args.ps ?? 20,
        limit: args.limit,
        includeTags: args.include_tags !== false,
        tagLimit: args.tag_limit ?? 20,
      }),
  },
  {
    name: 'weekly_issues',
    title: '每周必看期数',
    description: '列出 B 站每周必看的期数、主题与链接（对应 /v/popular/weekly）。',
    annotations: readOnly(),
    inputSchema: schema({
      limit: num('返回期数 1-50', { default: 12, minimum: 1, maximum: 50 }),
    }),
    handler: async (args, ctx) => weeklyIssues(ctx.client, { limit: args.limit ?? 12 }),
  },
  {
    name: 'weekly_list',
    title: '每周必看单期',
    description:
      '获取指定期数的每周必看视频列表（对应 /v/popular/weekly?num=395）。不传 number 时默认最新一期。返回标题、链接、标签等。',
    annotations: readOnly(),
    inputSchema: schema({
      number: num('期数，例如 395', { minimum: 1 }),
      limit: num('返回条数 1-100', { default: 50, minimum: 1, maximum: 100 }),
      include_tags: bool('是否补齐标签（默认 true）', { default: true }),
      tag_limit: num('最多补标签条数', { default: 20, minimum: 0, maximum: 100 }),
    }),
    handler: async (args, ctx) =>
      weeklyList(ctx.client, {
        number: args.number,
        limit: args.limit ?? 50,
        includeTags: args.include_tags !== false,
        tagLimit: args.tag_limit ?? 20,
      }),
  },
  {
    name: 'precious_list',
    title: '入站必刷',
    description: '获取 B 站“入站必刷”列表（扩展能力）。',
    annotations: readOnly(),
    inputSchema: schema({
      limit: num('返回条数 1-100', { default: 20, minimum: 1, maximum: 100 }),
      include_tags: bool('是否补齐标签', { default: true }),
      tag_limit: num('最多补标签条数', { default: 20, minimum: 0, maximum: 100 }),
    }),
    handler: async (args, ctx) =>
      preciousList(ctx.client, {
        limit: args.limit ?? 20,
        includeTags: args.include_tags !== false,
        tagLimit: args.tag_limit ?? 20,
      }),
  },
  {
    name: 'video_info',
    title: '视频详情',
    description: '获取视频详情：标题、简介、封面、UP 主、统计、分P、标签、可用字幕语言。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      page: num('分P 序号，从 1 开始', { default: 1, minimum: 1 }),
      include_subtitles: bool('是否查询可用字幕语言（默认 true）', { default: true }),
    }, ['video']),
    handler: async (args, ctx) =>
      videoInfo(ctx.client, {
        bvid: args.video,
        page: args.page ?? 1,
        includeSubtitles: args.include_subtitles !== false,
      }),
  },
  {
    name: 'video_transcript',
    title: '视频字幕/转写文本',
    description:
      '读取视频字幕全文与时间分段。B 站 AI 字幕通常可用；无字幕时返回可用语言与改用 video_frames 的提示。支持多语言字幕。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      page: num('分P 序号，从 1 开始', { default: 1, minimum: 1 }),
      lang: str('首选字幕语言，例如 ai-zh、zh-CN、ai-en；不传则自动选择中文优先'),
    }, ['video']),
    handler: async (args, ctx) =>
      getTranscript(ctx.client, {
        bvid: args.video,
        page: args.page ?? 1,
        lang: args.lang,
      }),
  },
  {
    name: 'video_frames',
    title: '视频关键帧截图',
    description:
      '截取视频关键帧。type=frames 返回单帧列表（显式 times 最多 12 个）；type=grid 把最多 81 帧拼成最多 9 张图（每张最多 9 帧，最后一张自动接近正方形并留黑位），frames 返回所有拼图；DASH 抽帧失败时回退到 videoshot 缩略图（需要 ffmpeg）。支持 times 指定关键帧时间；可传 timeout_ms 放宽单帧超时，单帧失败会用更低宽度重试一次。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      times: {
        description: '时间点数组，例如 ["10%","50%","1:23"] 或 [12, 60]；frames 模式最多 12 个，grid 模式最多 81 个；不传则按 count 均匀取点',
        anyOf: [
          { type: 'string' },
          { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'number' }] }, minItems: 1, maxItems: 81 },
        ],
      },
      type: str('返回类型：frames 单帧列表；grid 拼图（默认 frames）', { enum: ['frames', 'grid'], default: 'frames' }),
      count: num('关键帧数：frames 1-6；grid 1-81（最多 9 张拼图）', { minimum: 1, maximum: 81 }),
      frame_height: num('grid 单帧高度（720p=720）', { default: 720, minimum: 360, maximum: 1080 }),
      labels: bool('grid 每格左上角白色序号（默认 true）', { default: true }),
      width: num('frames 模式输出宽度 320-1920', { default: 960, minimum: 320, maximum: 1920 }),
      page: num('分P 序号', { default: 1, minimum: 1 }),
      max_height: num('选流最大高度', { default: 1080, minimum: 360, maximum: 2160 }),
      fallback: bool('抽帧失败时回退 videoshot 缩略图', { default: true }),
      timeout_ms: num('单帧 ffmpeg 超时（毫秒）；失败会自动降宽度重试一次', { default: 45000, minimum: 10000, maximum: 180000 }),
      max_images: num('随结果返回的图片数量 1-9', { default: 3, minimum: 1, maximum: 9 }),
    }, ['video']),
    handler: async (args, ctx) => {
      const type = args.type || 'frames';
      const count = args.count;
      if (type === 'frames' && count > 6) {
        throw new Error('frames 模式 count 最多 6；需要更多请传 type="grid"');
      }
      const explicitTimes = Array.isArray(args.times)
        ? args.times
        : typeof args.times === 'string' && args.times.trim()
          ? args.times.split(',').filter((part) => part.trim())
          : [];
      if (type === 'frames' && explicitTimes.length > 12) {
        throw new Error('frames 模式最多 12 个时间点；需要更多请传 type="grid"');
      }
      const result = await videoFrames(ctx.client, {
        bvid: args.video,
        times: args.times,
        count,
        type,
        frameHeight: args.frame_height ?? 720,
        labels: args.labels !== false,
        width: args.width ?? 960,
        page: args.page ?? 1,
        maxHeight: args.max_height ?? 1080,
        fallback: args.fallback !== false,
        timeoutMs: args.timeout_ms ?? 45000,
      });
      let images = await framesAsImages(result.frames, { limit: args.max_images ?? 3 });
      if (!images.length && result.sprite) {
        try {
          images = [await imageFile(result.sprite)];
        } catch {
          images = [];
        }
      }
      return {
        ...result,
        __images: images,
        hint:
          result.frame_source === 'videoshot'
            ? 'DASH 抽帧不可用，九宫格已回退到 videoshot 缩略图（分辨率较低）。'
            : result.source === 'videoshot'
              ? result.sprite_only
                ? '已回退到整张缩略图雪碧图；安装 ffmpeg 后可裁切为单帧。'
                : '已回退到低分辨率缩略图；如需更清晰画面，可安装 ffmpeg 或检查视频是否可播放。'
              : undefined,
      };
    },
  },
  {
    name: 'image_download',
    title: '下载 B站图片',
    description:
      '把 B站图床图片（*.hdslb.com / *.biliimg.com，仅 https）下载到本地缓存目录并返回绝对路径；默认不把图片放进上下文。可选 include_image_data 在体积预算内直接返回图片。单张上限 20MB，最多 9 张。',
    annotations: readOnly(),
    inputSchema: schema(
      {
        urls: arr('图片 URL 数组（1-9 张）', {
          items: { type: 'string' },
          minItems: 1,
          maxItems: 9,
        }),
        include_image_data: bool('是否同时返回图片数据（单张 4MB、合计 9MB 预算）', { default: false }),
      },
      ['urls'],
    ),
    handler: async (args) =>
      downloadImages({ urls: args.urls, includeImageData: Boolean(args.include_image_data) }),
  },
  {
    name: 'danmaku',
    title: '视频弹幕',
    description: '读取视频当前弹幕（WBI 分段 protobuf 接口），支持条数限制和关键词过滤。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      limit: num('返回条数 1-5000', { default: 100, minimum: 1, maximum: 5000 }),
      keyword: str('按弹幕文本过滤'),
    }, ['video']),
    handler: async (args, ctx) =>
      listDanmaku(ctx.client, {
        bvid: args.video,
        limit: args.limit ?? 100,
        keyword: args.keyword,
      }),
  },
  {
    name: 'comments',
    title: '评论区（视频/动态）',
    description:
      '读取视频或动态评论区，包含评论内容、作者、点赞数、state、@成员和楼中楼回复。video 与 dynamic_id 二选一；两者都使用 WBI 游标接口（offset 优先，page 便捷翻页），主评论每页固定 20 条，置顶评论单独返回在 top_replies 并带 is_top。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      dynamic_id: str('动态 ID；与 video 二选一'),
      page: num('页码（最多 20 页）', { default: 1, minimum: 1, maximum: 20 }),
      ps: num('传 root 读取楼中楼时每页 1-49；主评论固定 20 条/页', { default: 20, minimum: 1, maximum: 49 }),
      sort: str('排序', { enum: ['hot', 'time'], default: 'hot' }),
      offset: str('评论游标；优先于 page'),
      root: str('可选：根评论 rpid；传了就读取该评论的楼中楼回复'),
    }),
    handler: async (args, ctx) => {
      if (!args.video && !args.dynamic_id) throw new Error('需要提供 video 或 dynamic_id');
      if (args.video && args.dynamic_id) throw new Error('video 与 dynamic_id 只能提供其中一个');
      return listComments(ctx.client, {
        bvid: args.video,
        dynamicId: args.dynamic_id,
        page: args.page ?? 1,
        ps: args.ps ?? 20,
        sort: args.sort || 'hot',
        offset: args.offset,
        root: args.root,
      });
    },
  },
  {
    name: 'search',
    title: '搜索视频/用户',
    description: '按关键词搜索 B 站视频或用户；视频结果含 BV 号、链接、作者、标签。',
    annotations: readOnly(),
    inputSchema: schema({
      keyword: str('搜索关键词'),
      type: str('搜索类型', { enum: ['video', 'user'], default: 'video' }),
      page: num('页码', { default: 1, minimum: 1 }),
      limit: num('返回条数 1-50', { default: 20, minimum: 1, maximum: 50 }),
      order: str('排序：totalrank / click / pubdate / dm / stow', { default: 'totalrank' }),
      min_play: num('只保留播放量不低于该值的视频；0 表示不过滤', { default: 0, minimum: 0 }),
    }, ['keyword']),
    handler: async (args, ctx) =>
      search(ctx.client, {
        keyword: args.keyword,
        type: args.type || 'video',
        page: args.page ?? 1,
        limit: args.limit ?? 20,
        order: args.order || 'totalrank',
        minPlay: args.min_play ?? 0,
      }),
  },
  {
    name: 'user_info',
    title: '用户信息',
    description: '获取 UP 主/用户的名片信息、等级、粉丝数、关注数。',
    annotations: readOnly(),
    inputSchema: schema({ mid: str('用户 UID') }, ['mid']),
    handler: async (args, ctx) => userInfo(ctx.client, { mid: args.mid }),
  },
  {
    name: 'user_videos',
    title: '用户投稿',
    description: '获取指定 UP 主的投稿视频列表。',
    annotations: readOnly(),
    inputSchema: schema({
      mid: str('用户 UID'),
      page: num('页码', { default: 1, minimum: 1 }),
      limit: num('每页 1-50', { default: 20, minimum: 1, maximum: 50 }),
      order: str('排序：pubdate / click / stow', { default: 'pubdate' }),
    }, ['mid']),
    handler: async (args, ctx) =>
      userVideos(ctx.client, {
        mid: args.mid,
        page: args.page ?? 1,
        limit: args.limit ?? 20,
        order: args.order || 'pubdate',
      }),
  },
  {
    name: 'user_likes',
    title: '用户最近点赞',
    description: '读取指定用户最近点赞的视频（B站公开数据；对方在隐私设置里隐藏时会返回权限错误）。',
    annotations: readOnly(),
    inputSchema: schema({ mid: str('用户 UID') }, ['mid']),
    handler: async (args, ctx) => userLikedVideos(ctx.client, { mid: args.mid }),
  },
  {
    name: 'user_coins',
    title: '用户最近投币',
    description: '读取指定用户最近投币的视频，含投币数量和时间（B站公开数据；对方隐藏时会返回权限错误）。',
    annotations: readOnly(),
    inputSchema: schema({ mid: str('用户 UID') }, ['mid']),
    handler: async (args, ctx) => userCoinedVideos(ctx.client, { mid: args.mid }),
  },
  {
    name: 'list_followings',
    title: '关注列表',
    description: '获取当前账号（或指定用户）的关注列表，支持分页。',
    annotations: readOnly(),
    inputSchema: schema({
      mid: str('用户 UID；不传则使用当前登录账号'),
      page: num('页码', { default: 1, minimum: 1 }),
      ps: num('每页 1-50', { default: 50, minimum: 1, maximum: 50 }),
    }),
    handler: async (args, ctx) =>
      listFollowings(ctx.client, {
        mid: args.mid,
        page: args.page ?? 1,
        ps: args.ps ?? 50,
      }),
  },
  {
    name: 'list_followers',
    title: '粉丝列表（扩展）',
    description: '获取当前账号（或指定用户）的粉丝列表。',
    annotations: readOnly(),
    inputSchema: schema({
      mid: str('用户 UID；不传则使用当前登录账号'),
      page: num('页码', { default: 1, minimum: 1 }),
      ps: num('每页 1-50', { default: 50, minimum: 1, maximum: 50 }),
    }),
    handler: async (args, ctx) =>
      listFollowers(ctx.client, { mid: args.mid, page: args.page ?? 1, ps: args.ps ?? 50 }),
  },
  {
    name: 'list_favorites',
    title: '收藏夹与收藏内容',
    description:
      '不传 folder_id 时列出收藏夹（传 mid 时列出该用户的公开收藏夹）；传 folder_id 时读取该收藏夹的视频内容（支持分页）。',
    annotations: readOnly(),
    inputSchema: schema({
      folder_id: str('收藏夹 media_id；不传则只列收藏夹'),
      mid: str('用户 UID；不传 folder_id 时生效，不传则列自己的收藏夹'),
      page: num('页码', { default: 1, minimum: 1 }),
      ps: num('每页 1-40', { default: 20, minimum: 1, maximum: 40 }),
      keyword: str('收藏夹内搜索关键词'),
      order: str('排序：mtime / view / pubtime', { default: 'mtime' }),
    }),
    handler: async (args, ctx) =>
      listFavorites(ctx.client, {
        folderId: args.folder_id,
        mid: args.mid,
        page: args.page ?? 1,
        ps: args.ps ?? 20,
        keyword: args.keyword || '',
        order: args.order || 'mtime',
      }),
  },
  {
    name: 'user_favorite_folders',
    title: '用户公开收藏夹',
    description: '列出指定用户的公开收藏夹；收藏内容用 list_favorites 传 folder_id 读取。',
    annotations: readOnly(),
    inputSchema: schema(
      {
        mid: str('用户 UID'),
        page: num('页码', { default: 1, minimum: 1 }),
        ps: num('每页 1-40', { default: 20, minimum: 1, maximum: 40 }),
      },
      ['mid'],
    ),
    handler: async (args, ctx) =>
      listPublicFavoriteFolders(ctx.client, {
        mid: args.mid,
        page: args.page ?? 1,
        ps: args.ps ?? 20,
      }),
  },
  {
    name: 'notifications',
    title: '回复 / @ / 点赞通知',
    description:
      '读取 B 站消息中心通知。kind=unread 返回未读数；reply 返回“回复我的”；at 返回“@ 我的”；like 返回“收到的赞”。回复/@ 通知的 source 含 rpid、root_rpid、target_rpid，可直接用于楼中楼。读取回复/@/赞会更新消息中心已读状态（B站接口行为）。',
    annotations: readOnly(),
    inputSchema: schema({
      kind: str('通知类型', { enum: ['unread', 'reply', 'at', 'like'], default: 'unread' }),
      page: num('页码（reply/at/like 有效）', { default: 1, minimum: 1 }),
      ps: num('每页 1-20', { default: 20, minimum: 1, maximum: 20 }),
    }),
    handler: async (args, ctx) => {
      const kind = args.kind || 'unread';
      if (kind === 'unread') return unreadNotifications(ctx.client);
      if (kind === 'reply') return replyNotifications(ctx.client, { page: args.page ?? 1, ps: args.ps ?? 20 });
      if (kind === 'at') return atNotifications(ctx.client, { page: args.page ?? 1, ps: args.ps ?? 20 });
      return likeNotifications(ctx.client, { page: args.page ?? 1, ps: args.ps ?? 20 });
    },
  },
  {
    name: 'messages',
    title: '私信会话 / 聊天记录',
    description:
      '不传 talker_id 时列出私信会话；传 talker_id 时读取与该用户的聊天记录（按时间升序）。读取聊天记录会标记该会话已读（B站接口行为）。',
    annotations: readOnly(),
    inputSchema: schema({
      talker_id: str('会话对方的 UID；不传则列出会话'),
      limit: num('会话数或消息数 1-100', { default: 20, minimum: 1, maximum: 100 }),
    }),
    handler: async (args, ctx) => {
      if (args.talker_id) {
        return fetchSessionMessages(ctx.client, { talkerId: args.talker_id, limit: args.limit ?? 30 });
      }
      return listSessions(ctx.client, { limit: args.limit ?? 20 });
    },
  },
  {
    name: 'dynamic_feed',
    title: '关注动态流',
    description:
      '读取关注动态流，包含作者、文本、图片、视频卡片与互动数。支持翻页：用返回的 next_offset 作为 offset 继续，或直接传 page；B 站每页 20 条。',
    annotations: readOnly(),
    inputSchema: schema({
      page: num('页码，从 1 开始；不传 offset 时生效', { default: 1, minimum: 1, maximum: 20 }),
      offset: str('游标；优先于 page。把上一页返回的 next_offset 传进来'),
      type: str('动态流类型', { enum: ['all', 'video', 'article'], default: 'all' }),
    }),
    handler: async (args, ctx) => {
      return dynamicFeed(ctx.client, {
        page: args.page ?? 1,
        offset: args.offset,
        type: args.type || 'all',
      });
    },
  },
  {
    name: 'user_dynamics',
    title: '用户动态流',
    description:
      '读取指定用户的空间动态流；不传 mid 时读取当前登录账号自己的动态。支持 offset 游标，或 page 便捷翻页。',
    annotations: readOnly(),
    inputSchema: schema({
      mid: str('用户 UID；不传则读取自己的动态'),
      page: num('页码，从 1 开始；不传 offset 时生效', { default: 1, minimum: 1, maximum: 20 }),
      offset: str('游标；优先于 page。把上一页返回的 next_offset 传进来'),
    }),
    handler: async (args, ctx) =>
      userDynamics(ctx.client, {
        mid: args.mid,
        page: args.page ?? 1,
        offset: args.offset,
      }),
  },
  {
    name: 'dynamic_detail',
    title: '单条动态详情',
    description: '按动态 ID 读取单条动态的正文、图片、视频卡片、作者、互动数和置顶标记。',
    annotations: readOnly(),
    inputSchema: schema({ dynamic_id: str('动态 ID') }, ['dynamic_id']),
    handler: async (args, ctx) => dynamicDetail(ctx.client, { dynamicId: args.dynamic_id }),
  },
  {
    name: 'history',
    title: '观看历史',
    description: '读取当前账号的观看历史（扩展能力）。',
    annotations: readOnly(),
    inputSchema: schema({
      ps: num('返回条数 1-30', { default: 20, minimum: 1, maximum: 30 }),
    }),
    handler: async (args, ctx) => watchHistory(ctx.client, { ps: args.ps ?? 20 }),
  },
  {
    name: 'toview',
    title: '稍后再看（扩展）',
    description: '读取当前账号的“稍后再看”列表。',
    annotations: readOnly(),
    inputSchema: schema({
      ps: num('返回条数 1-30', { default: 20, minimum: 1, maximum: 30 }),
    }),
    handler: async (args, ctx) => toviewList(ctx.client, { ps: args.ps ?? 20 }),
  },
  {
    name: 'related_videos',
    title: '相关推荐（扩展）',
    description: '读取某个视频的相关推荐列表。',
    annotations: readOnly(),
    inputSchema: schema({
      video: videoRef,
      limit: num('返回条数 1-50', { default: 20, minimum: 1, maximum: 50 }),
    }, ['video']),
    handler: async (args, ctx) => relatedVideos(ctx.client, { bvid: args.video, limit: args.limit ?? 20 }),
  },
  {
    name: 'like_video',
    title: '点赞 / 取消点赞',
    description: '点赞或取消点赞视频。默认只预览，不执行；confirm=true 才真正发送请求。可逆。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      video: videoRef,
      like: bool('true 点赞，false 取消', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['video']),
    handler: async (args, ctx) =>
      likeVideo(ctx.client, { bvid: args.video, like: args.like !== false, confirm: args.confirm === true }),
  },
  {
    name: 'coin_video',
    title: '投币',
    description:
      '给视频投 1-2 枚硬币。默认只预览；confirm=true 才执行。硬币不可撤销，请先确认余额与数量。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      multiply: num('投币数量 1-2', { default: 1, minimum: 1, maximum: 2 }),
      select_like: bool('是否同时点赞', { default: false }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['video']),
    handler: async (args, ctx) =>
      coinVideo(ctx.client, {
        bvid: args.video,
        multiply: args.multiply ?? 1,
        selectLike: args.select_like === true,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'favorite_video',
    title: '收藏 / 取消收藏',
    description:
      '把视频加入或移出指定收藏夹。默认只预览；confirm=true 才执行。不传 folder_id 时会返回可用收藏夹列表。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      video: videoRef,
      folder_id: str('目标收藏夹 media_id（单收藏夹，兼容旧参数）'),
      folder_ids: arr('目标收藏夹 media_id 数组，可一次收藏到多个收藏夹', { items: { type: 'string' }, maxItems: 20 }),
      favorite: bool('true 收藏，false 取消', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['video']),
    handler: async (args, ctx) =>
      favoriteVideo(ctx.client, {
        bvid: args.video,
        folderId: args.folder_id,
        folderIds: args.folder_ids || [],
        favorite: args.favorite !== false,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'create_favorite_folder',
    title: '创建收藏夹',
    description: '创建自己的收藏夹。默认只预览；confirm=true 才创建。名称最多 20 字符，简介最多 200 字符。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      title: str('收藏夹名称', { minLength: 1, maxLength: 20 }),
      intro: str('收藏夹简介', { maxLength: 200 }),
      privacy: num('0 公开，1 私密', { default: 0, enum: [0, 1] }),
      confirm: bool('必须为 true 才创建', { default: false }),
    }, ['title']),
    handler: async (args, ctx) =>
      createFavoriteFolder(ctx.client, {
        title: args.title,
        intro: args.intro || '',
        privacy: args.privacy ?? 0,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'edit_favorite_folder',
    title: '修改收藏夹',
    description: '修改自己收藏夹的名称、简介或公开状态。默认只预览；confirm=true 才提交。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      folder_id: str('收藏夹 media_id'),
      title: str('新名称；不传则保持', { minLength: 1, maxLength: 20 }),
      intro: str('新简介；不传则保持', { maxLength: 200 }),
      privacy: num('0 公开，1 私密；不传则保持', { enum: [0, 1] }),
      confirm: bool('必须为 true 才提交', { default: false }),
    }, ['folder_id']),
    handler: async (args, ctx) =>
      editFavoriteFolder(ctx.client, {
        folderId: args.folder_id,
        title: args.title,
        intro: args.intro,
        privacy: args.privacy,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'delete_favorite_folder',
    title: '删除收藏夹',
    description: '删除自己的收藏夹，可一次删除多个。默认只预览；confirm=true 才删除。删除不可撤销。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      folder_ids: arr('收藏夹 media_id 数组', { items: { type: 'string' }, minItems: 1, maxItems: 20 }),
      folder_id: str('单个收藏夹 media_id（兼容参数）'),
      confirm: bool('必须为 true 才删除', { default: false }),
    }),
    handler: async (args, ctx) => {
      if (!args.folder_ids?.length && !args.folder_id) throw new Error('需要提供 folder_ids 或 folder_id');
      return deleteFavoriteFolder(ctx.client, {
        folderIds: args.folder_ids || [],
        folderId: args.folder_id,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'post_comment',
    title: '发表评论 / 回复',
    description:
      '在视频或动态下发表纯文本评论；提供 root/parent 可回复某条评论。只有 parent 与 root 不同（真正的楼中楼）才自动生成 回复 @父作者 : 前缀；直接回复顶层评论保持原文。API 图片评论会被 B 站隐藏，带图请用 post_image_comment（浏览器路径）。默认只预览；confirm=true 才发布。评论是公开内容。接口会自动对 /x/v2/reply/add 做 WBI 签名；state=11/17 可能是审核/索引延迟，返回 pending_review，不要据此立即删除。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      dynamic_id: str('动态 ID；与 video 二选一'),
      message: str('评论内容，最多 1000 字', { minLength: 1, maxLength: 1000 }),
      root: str('根评论 rpid（回复二级评论时）'),
      parent: str('父评论 rpid（回复某条评论时）'),
      mention_user_ids: arr('要显式 @ 的用户 UID 数组，最多 10 个', { items: { type: 'string' }, maxItems: 10 }),
      image_paths: arr('图片评论请用 post_image_comment；此参数会被拒绝', { items: { type: 'string' }, maxItems: 9 }),
      sync_to_dynamic: bool('发布动态评论时同时转发到我的动态', { default: false }),
      confirm: bool('必须为 true 才发布', { default: false }),
    }, ['message']),
    handler: async (args, ctx) => {
      if (!args.video && !args.dynamic_id) throw new Error('需要提供 video 或 dynamic_id');
      return postComment(ctx.client, {
        bvid: args.video,
        message: args.message,
        dynamicId: args.dynamic_id,
        root: args.root,
        parent: args.parent,
        mentionUserIds: args.mention_user_ids || [],
        imagePaths: args.image_paths || [],
        syncToDynamic: args.sync_to_dynamic === true,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'post_image_comment',
    title: '发表图片评论（浏览器）',
    description:
      '通过 agent-browser 浏览器路径发布带图评论，内部运行 src/media/post-image-comment.mjs。agent-browser 是外部依赖，需先安装或设置 AGENT_BROWSER_BIN。API 图片评论会被 B站隐藏，因此图片评论请用本工具。默认只预览；confirm=true 才发布。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      dynamic_id: str('动态 ID；与 video 二选一'),
      image_path: str('本地图片路径（jpg/png/gif，单张建议 <20MB）'),
      message: str('评论内容，最多 1000 字', { minLength: 1, maxLength: 1000 }),
      confirm: bool('必须为 true 才发布', { default: false }),
    }, ['image_path', 'message']),
    handler: async (args) => {
      if (!args.video && !args.dynamic_id) throw new Error('需要提供 video 或 dynamic_id');
      return postImageComment({
        video: args.video,
        dynamicId: args.dynamic_id,
        imagePath: args.image_path,
        message: args.message,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'like_comment',
    title: '评论点赞 / 取消点赞',
    description: '给视频或动态评论点赞/取消点赞。默认只预览；confirm=true 才执行。可逆。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      video: videoRef,
      dynamic_id: str('动态 ID；与 video 二选一'),
      rpid: str('评论 rpid'),
      like: bool('true 点赞，false 取消点赞', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['rpid']),
    handler: async (args, ctx) => {
      if (!args.video && !args.dynamic_id) throw new Error('需要提供 video 或 dynamic_id');
      if (args.video && args.dynamic_id) throw new Error('video 与 dynamic_id 只能提供其中一个');
      return likeComment(ctx.client, {
        bvid: args.video,
        dynamicId: args.dynamic_id,
        rpid: args.rpid,
        like: args.like !== false,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'like_dynamic',
    title: '动态点赞 / 取消点赞',
    description: '给动态点赞或取消点赞。默认只预览；confirm=true 才执行。可逆。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      dynamic_id: str('动态 ID'),
      like: bool('true 点赞，false 取消点赞', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['dynamic_id']),
    handler: async (args, ctx) =>
      likeDynamic(ctx.client, {
        dynamicId: args.dynamic_id,
        like: args.like !== false,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'delete_comment',
    title: '删除自己的评论',
    description:
      '删除当前账号自己的视频/动态评论。默认只预览；confirm=true 才删除。只能删除自己的评论，删除不可撤销。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      dynamic_id: str('动态 ID；与 video 二选一'),
      rpid: str('要删除的评论 rpid'),
      confirm: bool('必须为 true 才删除', { default: false }),
    }, ['rpid']),
    handler: async (args, ctx) => {
      if (!args.video && !args.dynamic_id) throw new Error('需要提供 video 或 dynamic_id');
      if (args.video && args.dynamic_id) throw new Error('video 与 dynamic_id 只能提供其中一个');
      return deleteComment(ctx.client, {
        bvid: args.video,
        dynamicId: args.dynamic_id,
        rpid: args.rpid,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'post_dynamic',
    title: '发布动态',
    description:
      '发布动态：文本、可选本地图片（最多 9 张）、@ 用户（最多 10 个），或传 video 转发一条视频卡片动态（scene=5）。默认只预览；confirm=true 才发布。动态是公开内容。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      text: str('动态正文，最多 2000 字', { maxLength: 2000 }),
      video: videoRef,
      image_paths: arr('本地图片路径数组，最多 9 张（jpg/png/gif）；与 video 二选一', {
        items: { type: 'string' },
        maxItems: 9,
      }),
      mention_user_ids: arr('要显式 @ 的用户 UID 数组，最多 10 个', {
        items: { type: 'string' },
        maxItems: 10,
      }),
      confirm: bool('必须为 true 才发布', { default: false }),
    }),
    handler: async (args, ctx) =>
      postDynamic(ctx.client, {
        text: args.text,
        video: args.video,
        imagePaths: args.image_paths || [],
        mentionUserIds: args.mention_user_ids || [],
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'delete_dynamic',
    title: '删除自己的动态',
    description: '删除当前账号自己的动态。默认只预览；confirm=true 才删除。只能删除自己的动态，删除不可撤销。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      dynamic_id: str('要删除的动态 ID'),
      confirm: bool('必须为 true 才删除', { default: false }),
    }, ['dynamic_id']),
    handler: async (args, ctx) =>
      deleteDynamic(ctx.client, {
        dynamicId: args.dynamic_id,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'top_dynamic',
    title: '置顶 / 取消置顶动态',
    description: '置顶或取消置顶自己的动态。默认只预览；confirm=true 才执行。只能操作自己的动态。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      dynamic_id: str('动态 ID'),
      top: bool('true 置顶，false 取消置顶', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['dynamic_id']),
    handler: async (args, ctx) =>
      topDynamic(ctx.client, {
        dynamicId: args.dynamic_id,
        top: args.top !== false,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'update_profile',
    title: '修改昵称 / 签名',
    description:
      '修改当前账号的昵称或签名。默认只预览；confirm=true 才提交。修改昵称会消耗 6 个硬币，且不可撤销；签名最多 70 字符。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      nickname: str('新昵称；不传则保持不变'),
      signature: str('新签名；不传则保持不变；空字符串表示清空', { maxLength: 70 }),
      confirm: bool('必须为 true 才提交', { default: false }),
    }),
    handler: async (args, ctx) => {
      if (args.nickname === undefined && args.signature === undefined) {
        throw new Error('需要提供 nickname 或 signature');
      }
      return updateProfile(ctx.client, {
        nickname: args.nickname,
        signature: args.signature,
        confirm: args.confirm === true,
      });
    },
  },
  {
    name: 'toview_video',
    title: '添加 / 移除稍后再看',
    description: '把视频加入或移出“稍后再看”。默认只预览；confirm=true 才执行。可逆。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      video: videoRef,
      add: bool('true 加入稍后再看，false 移除', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['video']),
    handler: async (args, ctx) =>
      toviewVideo(ctx.client, {
        bvid: args.video,
        add: args.add !== false,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'send_danmaku',
    title: '发送弹幕',
    description: '发送视频弹幕。默认只预览；confirm=true 才发送。弹幕是公开内容，可能进入审核。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      text: str('弹幕内容，最多 100 字', { minLength: 1, maxLength: 100 }),
      progress: num('出现时间（秒）', { default: 0, minimum: 0 }),
      color: num('颜色十进制值（0-16777215）', { default: 16777215, minimum: 0, maximum: 0xffffff }),
      fontsize: num('字号', { default: 25, minimum: 12, maximum: 64 }),
      mode: num('模式：1 滚动，4 底部，5 顶部', { default: 1, minimum: 1, maximum: 7 }),
      confirm: bool('必须为 true 才发送', { default: false }),
    }, ['video', 'text']),
    handler: async (args, ctx) =>
      sendDanmaku(ctx.client, {
        bvid: args.video,
        text: args.text,
        progress: args.progress ?? 0,
        color: args.color ?? 16777215,
        fontsize: args.fontsize ?? 25,
        mode: args.mode ?? 1,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'recall_danmaku',
    title: '撤回弹幕',
    description: '撤回自己发送的弹幕（通常限发送后 2 分钟内）。默认只预览；confirm=true 才执行。',
    annotations: write({ destructive: true, idempotent: false }),
    inputSchema: schema({
      video: videoRef,
      dmid: str('要撤回的弹幕 dmid'),
      confirm: bool('必须为 true 才撤回', { default: false }),
    }, ['video', 'dmid']),
    handler: async (args, ctx) =>
      recallDanmaku(ctx.client, {
        bvid: args.video,
        dmid: args.dmid,
        confirm: args.confirm === true,
      }),
  },
  {
    name: 'follow_user',
    title: '关注 / 取关',
    description: '关注或取关某个用户。默认只预览；confirm=true 才执行。可逆。',
    annotations: write({ destructive: false, idempotent: true }),
    inputSchema: schema({
      mid: str('目标用户 UID'),
      follow: bool('true 关注，false 取关', { default: true }),
      confirm: bool('必须为 true 才执行', { default: false }),
    }, ['mid']),
    handler: async (args, ctx) =>
      followUser(ctx.client, { mid: args.mid, follow: args.follow !== false, confirm: args.confirm === true }),
  },
  {
    name: 'send_message',
    title: '发送私信',
    description: '给指定用户发送私信。默认只预览；confirm=true 才发送。私信会立即送达对方。',
    annotations: write({ destructive: false, idempotent: false }),
    inputSchema: schema({
      receiver_id: str('接收者 UID'),
      text: str('私信内容，最多 2000 字节', { minLength: 1 }),
      confirm: bool('必须为 true 才发送', { default: false }),
    }, ['receiver_id', 'text']),
    handler: async (args, ctx) =>
      sendMessage(ctx.client, {
        receiverId: args.receiver_id,
        text: args.text,
        confirm: args.confirm === true,
      }),
  },
];

export const toolMap = new Map(tools.map((tool) => [tool.name, tool]));

function typeMatches(value, type) {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    default:
      return true;
  }
}

function validateValue(value, spec, path) {
  if (!spec || value === undefined) return;
  if (value === null) {
    throw new BiliError(`参数 ${path} 不能为 null`, {
      code: -400,
      hint: '省略可选参数即可；必填参数请提供有效值。',
    });
  }
  if (spec.anyOf) {
    const valid = spec.anyOf.some((branch) => {
      try {
        validateValue(value, branch, path);
        return true;
      } catch {
        return false;
      }
    });
    if (!valid) throw new BiliError(`参数 ${path} 类型不匹配`, { code: -400, hint: '检查参数类型。' });
    return;
  }
  if (spec.enum && !spec.enum.includes(value)) {
    throw new BiliError(`参数 ${path} 必须是 ${spec.enum.join(' / ')} 之一`, { code: -400 });
  }
  if (spec.type && !typeMatches(value, spec.type)) {
    throw new BiliError(`参数 ${path} 应为 ${spec.type}`, { code: -400, hint: 'MCP 客户端应按 inputSchema 传参。' });
  }
  if (typeof value === 'number') {
    if (spec.minimum !== undefined && value < spec.minimum) {
      throw new BiliError(`参数 ${path} 不能小于 ${spec.minimum}`, { code: -400 });
    }
    if (spec.maximum !== undefined && value > spec.maximum) {
      throw new BiliError(`参数 ${path} 不能大于 ${spec.maximum}`, { code: -400 });
    }
    if (spec.multipleOf !== undefined) {
      const quotient = value / spec.multipleOf;
      if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
        throw new BiliError(`参数 ${path} 必须是 ${spec.multipleOf} 的整数倍`, { code: -400 });
      }
    }
  }
  if (typeof value === 'string') {
    if (spec.minLength !== undefined && value.length < spec.minLength) {
      throw new BiliError(`参数 ${path} 长度不能小于 ${spec.minLength}`, { code: -400 });
    }
    if (spec.maxLength !== undefined && value.length > spec.maxLength) {
      throw new BiliError(`参数 ${path} 长度不能大于 ${spec.maxLength}`, { code: -400 });
    }
  }
  if (Array.isArray(value)) {
    if (spec.minItems !== undefined && value.length < spec.minItems) {
      throw new BiliError(`参数 ${path} 至少需要 ${spec.minItems} 项`, { code: -400 });
    }
    if (spec.maxItems !== undefined && value.length > spec.maxItems) {
      throw new BiliError(`参数 ${path} 最多 ${spec.maxItems} 项`, { code: -400 });
    }
    if (spec.items) value.forEach((item, index) => validateValue(item, spec.items, `${path}[${index}]`));
  }
}

export function validateToolArgs(tool, args) {
  const schema = tool.inputSchema || {};
  const properties = schema.properties || {};
  for (const key of schema.required || []) {
    if (args[key] === undefined) {
      throw new BiliError(`缺少必填参数：${key}`, { code: -400, hint: '检查工具参数。' });
    }
  }
  for (const [key, value] of Object.entries(args)) {
    if (!Object.prototype.hasOwnProperty.call(properties, key)) {
      if (schema.additionalProperties === false) {
        throw new BiliError(`未知参数：${key}`, {
          code: -400,
          hint: '检查参数拼写；可用参数见工具的 inputSchema。',
        });
      }
      continue;
    }
    validateValue(value, properties[key], key);
  }
}

export async function runTool(name, args, ctx) {
  const tool = toolMap.get(name);
  if (!tool) throw new Error(`未知工具：${name}`);
  const normalized = args || {};
  validateToolArgs(tool, normalized);
  return tool.handler(normalized, ctx);
}
