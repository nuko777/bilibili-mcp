import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildQuery, extractWbiKeys, getMixinKey, signParams } from '../src/core/wbi.mjs';
import { normalizeCookieObjects, parseCookieHeader, serializeCookies, missingLoginCookies } from '../src/core/cookies.mjs';
import { parseAgentBrowserCookies } from '../src/core/cookie-input.mjs';
import { authStatus } from '../src/api/account.mjs';
import { dynamicFeed, normalizeDynamic } from '../src/api/dynamics.mjs';
import { parseMessageContent, fetchSessionMessages } from '../src/api/messages.mjs';
import { normalizeVideo, parseVideoRef, resolveFrameTimes, formatDuration } from '../src/core/format.mjs';
import { selectVideoStream } from '../src/media/playurl.mjs';
import { BiliClient } from '../src/core/http.mjs';
import { choosePage, resolveShortVideoRef, search, userCoinedVideos, userLikedVideos } from '../src/api/videos.mjs';
import { popularList } from '../src/api/rankings.mjs';
import { replyNotifications } from '../src/api/notifications.mjs';
import { runTool, toolMap, validateToolArgs } from '../src/tools/index.mjs';
import { listComments, normalizeReply, resolveCommentTarget } from '../src/api/comments.mjs';
import {
  deleteFavoriteFolder,
  editFavoriteFolder,
  favoriteVideo,
  likeDynamic,
  postComment,
  postDynamic,
  recallDanmaku,
  replyAuthorName,
  sendDanmaku,
  sendMessage,
} from '../src/api/actions.mjs';
import { videoFrames } from '../src/media/frames.mjs';
import { listFavorites, listFavoriteFolders } from '../src/api/favorites.mjs';
import { decodeDanmakuSeg, decodeDanmakuView } from '../src/api/danmaku.mjs';
import { downloadImages, isAllowedImageUrl, pruneImageCache } from '../src/media/images.mjs';
import { postImageComment } from '../src/media/image-comment.mjs';

const IMG = '7cd084941338484aae1ad9425b84077c';
const SUB = '4932caff0ff746eab6f01bf08b70ac45';
const REPLY_DYNAMIC_ID = '1266139101724147736';
const REPLY_ROOT_RPID = '319015268737';
const REPLY_NESTED_RPID = '322744833472';

function commentReplyFake() {
  const calls = { posts: [], detail: 0, threads: 0 };
  const fake = {
    csrf: 'csrf-token',
    requireLogin() {},
    requireCsrf() {},
    clearCache() {},
    get: async (url) => {
      if (url.endsWith('/x/polymer/web-dynamic/v1/detail')) {
        calls.detail += 1;
        return {
          code: 0,
          data: {
            item: {
              id_str: REPLY_DYNAMIC_ID,
              type: 'DYNAMIC_TYPE_DRAW',
              basic: { comment_type: 11, comment_id_str: '414222524' },
              modules: {
                module_author: { mid: 12539868, name: '薇薇安是对的' },
                module_dynamic: { desc: { text: '动态正文' }, major: {} },
                module_stat: {
                  like: { count: 0, status: false },
                  comment: { count: 0 },
                  forward: { count: 0 },
                },
              },
            },
          },
        };
      }
      if (url.endsWith('/x/v2/reply/reply')) {
        calls.threads += 1;
        return {
          data: {
            root: { member: { uname: '薇薇安是对的' } },
            replies: [{ rpid_str: REPLY_NESTED_RPID, member: { uname: '汐儿不是鱼' } }],
            page: { count: 1 },
          },
        };
      }
      throw new Error(`unexpected endpoint: ${url}`);
    },
    postForm: async () => {
      throw new Error('comment/reply POST must use WBI signing');
    },
    postSignedForm: async (url, form) => {
      calls.posts.push({ url, form, signed: true });
      return { code: 0, message: 'OK', data: {} };
    },
  };
  return { fake, calls };
}

test('WBI mixin key and signature match a fixed vector', () => {
  const mixin = getMixinKey(IMG, SUB);
  assert.equal(mixin, 'ea1db124af3c7062474693fa704f4ff8');
  const signed = signParams({ foo: '114', bar: '514', zab: '1919810' }, mixin, { wts: 1700000000 });
  assert.equal(signed.wts, 1700000000);
  assert.equal(signed.w_rid, '8ae2d96aa0a4f8c5afa194a6ecca1bf9');
});

test('extractWbiKeys reads nav payload', () => {
  const keys = extractWbiKeys({
    data: { wbi_img: { img_url: `https://i0.hdslb.com/bfs/wbi/${IMG}.png`, sub_url: `https://i0.hdslb.com/bfs/wbi/${SUB}.png` } },
  });
  assert.equal(keys.imgKey, IMG);
  assert.equal(keys.subKey, SUB);
  assert.equal(keys.mixinKey.length, 32);
});

test('cookie parsing, serialization, dedupe and expiry', () => {
  const parsed = parseCookieHeader('SESSDATA=abc; bili_jct=xyz=1; empty=');
  assert.equal(parsed.SESSDATA, 'abc');
  assert.equal(parsed.bili_jct, 'xyz=1');
  assert.equal(serializeCookies(parsed), 'SESSDATA=abc; bili_jct=xyz=1; empty=');

  const normalized = normalizeCookieObjects([
    { name: 'SESSDATA', value: 'old', domain: '.bilibili.com', expires: 1 },
    { name: 'SESSDATA', value: 'new', domain: 'www.bilibili.com', expires: 9999999999 },
    { name: 'buvid3', value: 'b3', domain: '.bilibili.com', expires: -1 },
    { name: 'other', value: 'x', domain: '.example.com', expires: 9999999999 },
    { name: 'expired', value: 'x', domain: '.bilibili.com', expires: 1 },
  ]);
  assert.equal(normalized.SESSDATA, 'new');
  assert.equal(normalized.buvid3, 'b3');
  assert.equal(normalized.other, undefined);
  assert.equal(normalized.expired, undefined);
  assert.deepEqual(missingLoginCookies({ SESSDATA: 'a' }), ['bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'buvid3', 'buvid4']);
});

test('video references and frame time expressions', () => {
  assert.deepEqual(parseVideoRef('BV1xx411c7mD'), { bvid: 'BV1xx411c7mD', aid: null });
  assert.deepEqual(parseVideoRef('https://www.bilibili.com/video/BV1xx411c7mD/?p=2'), {
    bvid: 'BV1xx411c7mD',
    aid: null,
  });
  assert.deepEqual(parseVideoRef('av12345'), { bvid: null, aid: '12345' });
  assert.deepEqual(parseVideoRef({ bvid: 'BV1xx411c7mD' }), { bvid: 'BV1xx411c7mD', aid: null });
  assert.deepEqual(parseVideoRef({ bvid: 'https://www.bilibili.com/video/BV1xx411c7mD' }), {
    bvid: 'BV1xx411c7mD',
    aid: null,
  });
  assert.throws(() => parseVideoRef({ bvid: 'https://b23.tv/abc' }), /需要提供/);
  assert.deepEqual(resolveFrameTimes({ times: ['10%', '50%', '1:00'], duration: 200 }), [20, 60, 100]);
  assert.deepEqual(resolveFrameTimes({ count: 2, duration: 100 }), [15, 50]);
  assert.deepEqual(resolveFrameTimes({ times: ['10%', '30%', '55%', '80%'], count: 3, duration: 200 }), [20, 60, 110, 160]);
  assert.equal(formatDuration(355), '5:55');
});

test('video normalization keeps title, tags and URL', () => {
  const video = normalizeVideo(
    {
      bvid: 'BV1xx411c7mD',
      aid: 1,
      title: '<em>标题</em>',
      pic: 'http://i0.hdslb.com/a.jpg',
      duration: 355,
      owner: { mid: 2, name: 'UP', face: '//i0.hdslb.com/f.jpg' },
      stat: { view: 10, like: 2 },
      tags: [{ tag_name: '动画' }],
    },
    'test',
  );
  assert.equal(video.url, 'https://www.bilibili.com/video/BV1xx411c7mD');
  assert.equal(video.title, '标题');
  assert.equal(video.cover, 'https://i0.hdslb.com/a.jpg');
  assert.deepEqual(video.tags, ['动画']);
  assert.equal(video.owner.mid, '2');
});

test('message content parsing handles text, image and recall', () => {
  assert.equal(parseMessageContent({ msg_type: 1, content: '{"content":"你好"}' }).text, '你好');
  assert.equal(parseMessageContent({ msg_type: 2, content: '{"url":"//i0.hdslb.com/x.jpg"}' }).text, '[图片]');
  assert.equal(parseMessageContent({ msg_type: 13, content: '{}' }).text, '[撤回]');
});

test('fetchSessionMessages acknowledges the latest message as read', async () => {
  const calls = [];
  const client = {
    csrf: 'csrf-token',
    requireLogin() {},
    async getSigned(url, params) {
      assert.match(url, /fetch_session_msgs/);
      assert.equal(params.talker_id, '12539868');
      return {
        data: {
          messages: [
            { msg_key: 1, msg_seqno: 10, sender_uid: 2, receiver_id: 3, receiver_type: 1, msg_type: 1, content: '{"content":"hi"}', timestamp: 100 },
            { msg_key: 2, msg_seqno: 11, sender_uid: 2, receiver_id: 3, receiver_type: 1, msg_type: 1, content: '{"content":"yo"}', timestamp: 101 },
          ],
        },
      };
    },
    async postSignedForm(url, form) {
      calls.push({ url, form });
      return { code: 0 };
    },
  };
  const result = await fetchSessionMessages(client, { talkerId: '12539868' });
  assert.equal(result.read_ack, 'marked');
  assert.equal(result.read_side_effect, true);
  assert.equal(result.messages.length, 2);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /update_ack/);
  assert.deepEqual(calls[0].form, {
    talker_id: '12539868',
    session_type: 1,
    ack_seqno: '11',
    csrf: 'csrf-token',
  });
});

test('fetchSessionMessages keeps content when the read acknowledgement fails', async () => {
  const client = {
    csrf: 'csrf-token',
    requireLogin() {},
    async getSigned() {
      return {
        data: {
          messages: [
            { msg_key: 1, msg_seqno: 10, sender_uid: 2, receiver_id: 3, receiver_type: 1, msg_type: 1, content: '{"content":"hi"}', timestamp: 100 },
          ],
        },
      };
    },
    async postSignedForm() {
      throw new Error('ack down');
    },
  };
  const result = await fetchSessionMessages(client, { talkerId: '12539868' });
  assert.equal(result.read_ack, 'failed');
  assert.equal(result.read_side_effect, false);
  assert.match(result.read_ack_error, /ack down/);
  assert.equal(result.messages.length, 1);
});

test('fetchSessionMessages skips acknowledgement without a CSRF token', async () => {
  let ackCalled = false;
  const client = {
    csrf: '',
    requireLogin() {},
    async getSigned() {
      return {
        data: {
          messages: [
            { msg_key: 1, msg_seqno: 10, sender_uid: 2, receiver_id: 3, receiver_type: 1, msg_type: 1, content: '{"content":"hi"}', timestamp: 100 },
          ],
        },
      };
    },
    async postSignedForm() {
      ackCalled = true;
    },
  };
  const result = await fetchSessionMessages(client, { talkerId: '12539868' });
  assert.equal(result.read_ack, 'skipped');
  assert.equal(result.read_side_effect, false);
  assert.match(result.read_ack_error, /bili_jct/);
  assert.equal(ackCalled, false);
});

test('dynamic normalization extracts author, video card and stats', () => {
  const dynamic = normalizeDynamic({
    id_str: '1261291569711939586',
    type: 'DYNAMIC_TYPE_AV',
    modules: {
      module_author: { mid: 2, name: 'UP', face: 'https://i0.hdslb.com/f.jpg', pub_ts: '1792505728' },
      module_dynamic: {
        desc: null,
        major: {
          archive: {
            bvid: 'BV1Ndnw6KEAq',
            title: '视频标题',
            cover: 'http://i0.hdslb.com/c.jpg',
            duration_text: '00:13',
            stat: { play: '1632' },
          },
        },
      },
      module_stat: {
        like: { count: 268, status: false },
        comment: { count: 6 },
        forward: { count: 1 },
      },
    },
  });
  assert.equal(dynamic.id, '1261291569711939586');
  assert.equal(dynamic.author.name, 'UP');
  assert.equal(dynamic.video.bvid, 'BV1Ndnw6KEAq');
  assert.equal(dynamic.video.play, 1632);
  assert.equal(dynamic.stat.like, 268);
  assert.equal(dynamic.stat.liked, false);
  assert.equal(dynamic.url, 'https://t.bilibili.com/1261291569711939586');
});

test('forward dynamics keep one level of the original item', () => {
  const dynamic = normalizeDynamic({
    id_str: '111',
    type: 'DYNAMIC_TYPE_FORWARD',
    modules: {
      module_author: { mid: 1, name: '转发者' },
      module_dynamic: { desc: { text: '解锁新形象！' } },
      module_stat: { like: { count: 1, status: false }, comment: { count: 0 }, forward: { count: 2 } },
    },
    orig: {
      id_str: '222',
      type: 'DYNAMIC_TYPE_DRAW',
      modules: {
        module_author: { mid: 2, name: '原作者' },
        module_dynamic: { desc: { text: '被转发的原文' }, major: { draw: { items: [] } } },
        module_stat: { like: { count: 5, status: true }, comment: { count: 3 }, forward: { count: 1 } },
      },
      orig: { id_str: 'stale' },
    },
  });
  assert.equal(dynamic.is_forward, true);
  assert.equal(dynamic.text, '解锁新形象！');
  assert.equal(dynamic.orig_id, '222');
  assert.equal(dynamic.orig.id, '222');
  assert.equal(dynamic.orig.author.name, '原作者');
  assert.equal(dynamic.orig.text, '被转发的原文');
  assert.equal(dynamic.orig.stat.like, 5);
  assert.equal(dynamic.orig.orig, null);
  assert.equal('orig_missing' in dynamic, false);
});

test('forward dynamics without an original mark orig_missing', () => {
  const dynamic = normalizeDynamic({
    id_str: '333',
    type: 'DYNAMIC_TYPE_FORWARD',
    modules: { module_author: { mid: 1, name: '转发者' }, module_dynamic: { desc: { text: '原文已删除' } } },
  });
  assert.equal(dynamic.is_forward, true);
  assert.equal(dynamic.orig, null);
  assert.equal(dynamic.orig_id, null);
  assert.equal(dynamic.orig_missing, true);
});

test('non-forward dynamics have no orig fields', () => {
  const dynamic = normalizeDynamic({
    id_str: '444',
    type: 'DYNAMIC_TYPE_DRAW',
    modules: { module_author: { mid: 1, name: 'UP' }, module_dynamic: { desc: { text: '普通动态' } } },
  });
  assert.equal(dynamic.orig, null);
  assert.equal(dynamic.orig_id, null);
  assert.equal('orig_missing' in dynamic, false);
});

test('forwarded original caps pictures at nine', () => {
  const pics = Array.from({ length: 12 }, (_, index) => ({
    src: `https://i0.hdslb.com/bfs/p${index}.jpg`,
    width: 10,
    height: 10,
  }));
  const dynamic = normalizeDynamic({
    id_str: '555',
    type: 'DYNAMIC_TYPE_FORWARD',
    modules: { module_author: { mid: 1, name: '转发者' }, module_dynamic: { desc: { text: '转发' } } },
    orig: {
      id_str: '666',
      type: 'DYNAMIC_TYPE_DRAW',
      modules: {
        module_author: { mid: 2, name: '原作者' },
        module_dynamic: { desc: { text: '原文' }, major: { draw: { items: pics } } },
      },
    },
  });
  assert.equal(dynamic.orig.pics.length, 9);
  assert.equal(dynamic.orig.pics_total, 12);
});

test('dynamic feed items keep the forwarded original', async () => {
  const fake = {
    get: async () => ({
      data: {
        items: [
          {
            id_str: '777',
            type: 'DYNAMIC_TYPE_FORWARD',
            modules: { module_author: { mid: 1, name: '转发者' }, module_dynamic: { desc: { text: '转发语' } } },
            orig: {
              id_str: '888',
              type: 'DYNAMIC_TYPE_DRAW',
              modules: { module_author: { mid: 2, name: '原作者' }, module_dynamic: { desc: { text: '原文' } } },
            },
          },
        ],
        offset: '',
        has_more: false,
      },
    }),
  };
  const feed = await dynamicFeed(fake, { page: 1 });
  assert.equal(feed.items.length, 1);
  assert.equal(feed.items[0].orig.id, '888');
  assert.equal(feed.items[0].orig.text, '原文');
});

test('like_dynamic previews and sends the captured opus thumb request', async () => {
  const calls = [];
  let liked = false;
  const item = () => ({
    id_str: '1266049845884354566',
    type: 'DYNAMIC_TYPE_DRAW',
    modules: {
      module_author: { mid: 2, name: 'UP' },
      module_dynamic: { desc: { text: '动态正文' } },
      module_stat: {
        like: { count: 2442, status: liked },
        comment: { count: 28 },
        forward: { count: 20 },
      },
    },
  });
  const fake = {
    csrf: 'csrf-token',
    requireLogin() {},
    requireCsrf() {},
    clearCache() {},
    get: async (url, params, options) => {
      assert.match(url, /\/x\/polymer\/web-dynamic\/v1\/detail$/);
      calls.push({ kind: 'get', options });
      return { code: 0, data: { item: item() } };
    },
    postJson: async (url, body, options) => {
      calls.push({ kind: 'post', url, body, options });
      return { code: 0, message: 'OK', ttl: 1, data: {} };
    },
  };

  const preview = await likeDynamic(fake, { dynamicId: '1266049845884354566' });
  assert.equal(preview.dry_run, true);
  assert.equal(preview.action, 'like_dynamic');
  assert.equal(preview.details.current_liked, false);
  assert.equal(calls.filter((call) => call.kind === 'post').length, 0);

  liked = false;
  const result = await likeDynamic(fake, { dynamicId: '1266049845884354566', confirm: true });
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(result.liked, true);
  const post = calls.find((call) => call.kind === 'post');
  assert.match(post.url, /\/x\/dynamic\/feed\/dyn\/thumb\?csrf=csrf-token$/);
  assert.deepEqual(post.body, {
    dyn_id_str: '1266049845884354566',
    up: 1,
    spmid: '333.1369.0.0',
  });
  assert.equal(post.options.retry, 0);
  assert.equal(post.options.referer, 'https://www.bilibili.com/opus/1266049845884354566');
  assert.equal(calls.filter((call) => call.kind === 'get').at(-1).options.cacheTtl, 0);

  calls.length = 0;
  liked = true;
  const noop = await likeDynamic(fake, { dynamicId: '1266049845884354566', confirm: true });
  assert.equal(noop.changed, false);
  assert.equal(calls.filter((call) => call.kind === 'post').length, 0);

  calls.length = 0;
  liked = true;
  const unlike = await likeDynamic(fake, {
    dynamicId: '1266049845884354566',
    like: false,
    confirm: true,
  });
  assert.equal(unlike.action, 'unlike_dynamic');
  assert.equal(calls.find((call) => call.kind === 'post').body.up, 2);
});

test('stream selection prefers AVC and respects max height', () => {
  const dash = {
    video: [
      { codecid: 12, height: 1080, bandwidth: 3000, baseUrl: 'hevc' },
      { codecid: 7, height: 1080, bandwidth: 2000, baseUrl: 'avc1080' },
      { codecid: 7, height: 720, bandwidth: 4000, baseUrl: 'avc720' },
      { codecid: 7, height: 2160, bandwidth: 9000, baseUrl: 'avc4k' },
    ],
  };
  assert.equal(selectVideoStream(dash, { maxHeight: 1080 }).baseUrl, 'avc1080');
  assert.equal(selectVideoStream(dash, { maxHeight: 720 }).baseUrl, 'avc720');
  assert.equal(selectVideoStream(dash, { maxHeight: 2160 }).baseUrl, 'avc4k');
});

test('WBI signature and final query share one encoder', () => {
  const mixin = getMixinKey(IMG, SUB);
  const signed = signParams({ q: 'DeepSeek R1', mark: "a!b'c(d)e*f" }, mixin, { wts: 1700000000 });
  const query = buildQuery(signed, { sort: true });
  assert.match(query, /q=DeepSeek%20R1/);
  assert.match(query, /mark=abcdef/);
  assert.doesNotMatch(query, /\+/);
});

test('empty times and decimal pages are handled early', () => {
  assert.throws(() => resolveFrameTimes({ times: [], duration: 100 }), /不能为空/);
  const view = { cid: 1, title: 'v', duration: 10, pages: [
    { page: 1, cid: 1, part: 'p1', duration: 10 },
    { page: 2, cid: 2, part: 'p2', duration: 10 },
    { page: 3, cid: 3, part: 'p3', duration: 10 },
  ] };
  assert.equal(choosePage(view, 2.9).page, 2);
});

test('tool argument validation rejects string booleans and missing required fields', () => {
  const like = toolMap.get('like_video');
  assert.throws(() => validateToolArgs(like, { video: 'BV1xx411c7mD', like: 'false' }), /应为 boolean/);
  assert.throws(() => validateToolArgs(like, {}), /缺少必填参数/);
});

test('OPUS dynamic resolves its own comment subject', async () => {
  const fake = {
    get: async () => ({
      data: {
        item: {
          id_str: '1261344079956934665',
          type: 'DYNAMIC_TYPE_DRAW',
          basic: { comment_type: 11, comment_id_str: '412834027', rid_str: '412834027' },
          modules: {
            module_author: { mid: '12539868', name: 'tester', pub_ts: '1' },
            module_dynamic: { major: { opus: { summary: { text: 'hello' } } } },
          },
        },
      },
    }),
  };
  const resolved = await resolveCommentTarget(fake, { dynamicId: '1261344079956934665' });
  assert.equal(resolved.kind, 'dynamic');
  assert.equal(resolved.oid, '412834027');
  assert.equal(resolved.type, 11);
  assert.equal(resolved.target.comment_oid, '412834027');
  assert.equal(resolved.target.comment_type, 11);
});

test('grid time resolution supports up to 81 explicit times', () => {
  const times = Array.from({ length: 81 }, (_, index) => index);
  const resolved = resolveFrameTimes({ times, duration: 100, maxTimes: 81 });
  assert.equal(resolved.length, 81);
  assert.equal(resolved[80], 80);
  assert.equal(resolveFrameTimes({ times, duration: 100 }).length, 12);
});

test('child comment replies keep state and is_up', () => {
  const reply = normalizeReply(
    {
      rpid_str: '1',
      member: { mid: 100, uname: 'root' },
      content: { message: 'root' },
      state: 0,
      replies: [
        {
          rpid_str: '2',
          member: { mid: 200, uname: 'child' },
          content: { message: 'child' },
          state: 17,
        },
      ],
    },
    { ownerMid: '100' },
  );
  assert.equal(reply.state, 0);
  assert.equal(reply.is_up, true);
  assert.equal(reply.is_top, false);
  assert.equal(reply.replies[0].state, 17);
  assert.equal(reply.replies[0].is_up, false);
  const pinned = normalizeReply(
    { rpid_str: '3', member: { mid: 100, uname: 'root' }, content: { message: 'pinned' }, state: 0 },
    { ownerMid: '100', isTop: true },
  );
  assert.equal(pinned.is_top, true);
});

test('comment pictures are normalized', () => {
  const reply = normalizeReply({
    rpid_str: '9',
    member: { mid: 1, uname: 'u' },
    content: {
      message: 'image',
      pictures: [{ img_src: '//i0.hdslb.com/a.jpg', img_width: 320, img_height: 180, img_size: 1.5 }],
    },
    state: 0,
  });
  assert.equal(reply.pictures[0].url, 'https://i0.hdslb.com/a.jpg');
  assert.equal(reply.pictures[0].width, 320);
  assert.equal(reply.pictures[0].height, 180);
});

test('tool argument validation rejects unknown fields, null and out-of-range values', () => {
  const like = toolMap.get('like_video');
  assert.throws(() => validateToolArgs(like, { video: 'BV1xx411c7mD', lik: true }), /未知参数/);
  assert.throws(() => validateToolArgs(like, { video: 'BV1xx411c7mD', like: null }), /不能为 null/);
  const danmaku = toolMap.get('send_danmaku');
  assert.throws(
    () => validateToolArgs(danmaku, { video: 'BV1xx411c7mD', text: 'hi', color: 0x1000000 }),
    /不能大于/,
  );
  const postDynamic = toolMap.get('post_dynamic');
  assert.throws(
    () => validateToolArgs(postDynamic, { text: 'hello', sync_to_dynamic: true }),
    /未知参数/,
  );
  const comments = toolMap.get('comments');
  assert.throws(
    () => validateToolArgs(comments, { video: 'BV1xx411c7mD', page: 21 }),
    /不能大于 20/,
  );
});

test('video_frames frames mode rejects more than 12 explicit times', async () => {
  await assert.rejects(
    runTool(
      'video_frames',
      { video: 'BV1xx411c7mD', times: Array.from({ length: 13 }, (_, index) => index) },
      {},
    ),
    /frames 模式最多 12 个时间点/,
  );
});

test('video_frames function also enforces the frames times cap', async () => {
  await assert.rejects(
    videoFrames({}, { bvid: 'BV1xx411c7mD', times: Array.from({ length: 13 }, (_, index) => index) }),
    /frames 模式最多 12 个时间点/,
  );
});

test('send_message dry-run validates without requiring CSRF', async () => {
  let csrfCalls = 0;
  const fake = {
    uid: '100',
    requireLogin() {},
    requireCsrf() {
      csrfCalls += 1;
      throw new Error('csrf should not be called during dry-run');
    },
  };
  const result = await sendMessage(fake, { receiverId: '200', text: 'hello' });
  assert.equal(csrfCalls, 0);
  assert.equal(result.dry_run, true);
  assert.equal(result.action, 'send_message');
  assert.equal(result.details.receiver_id, '200');
});

test('send_danmaku validates colour before touching the network', async () => {
  const fake = { requireLogin() {} };
  await assert.rejects(
    sendDanmaku(fake, { bvid: 'BV1xx411c7mD', text: 'hi', color: 0x1000000 }),
    /颜色/,
  );
});

test('nested reply author lookup paginates beyond the first page', async () => {
  const firstPage = Array.from({ length: 49 }, (_, index) => ({
    rpid_str: String(1000 + index),
    member: { uname: `u${index}` },
  }));
  const fake = {
    get: async (_url, params) => {
      if (params.pn === 1) {
        return {
          data: {
            root: { member: { uname: 'root' } },
            replies: firstPage,
            page: { count: 60 },
          },
        };
      }
      return {
        data: {
          root: { member: { uname: 'root' } },
          replies: [{ rpid_str: '9999', member: { uname: 'target' } }],
          page: { count: 60 },
        },
      };
    },
  };
  assert.equal(
    await replyAuthorName(fake, { oid: '1', type: 1, root: '1', parent: '9999' }),
    'target',
  );
  assert.equal(
    await replyAuthorName(fake, { oid: '1', type: 1, root: '1', parent: '1' }),
    'root',
  );
  assert.equal(
    await replyAuthorName(fake, { oid: '1', type: 1, root: '1', parent: 'missing' }),
    '',
  );
});

test('favorite folder edits read a fresh folder snapshot', async () => {
  const calls = [];
  const fake = {
    uid: '42',
    requireLogin() {},
    get: async (url, params, options) => {
      calls.push({ url, params, options });
      return {
        data: {
          list: [{ id: '7', title: 'old', intro: 'old intro', attr: 0, media_count: 2 }],
        },
      };
    },
  };
  const result = await editFavoriteFolder(fake, { folderId: '7', title: 'new' });
  assert.equal(result.dry_run, true);
  assert.equal(result.details.current_title, 'old');
  assert.equal(result.details.next_title, 'new');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.cacheTtl, 0);
});

test('favorite folder listings expose only media_id, never legacy fid', async () => {
  const fake = {
    uid: '42',
    get: async () => ({
      data: {
        list: [
          { id: 4312261209, fid: 43122612, title: '默认收藏夹', attr: 0, media_count: 28 },
        ],
      },
    }),
  };
  const result = await listFavoriteFolders(fake);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].id, '4312261209');
  assert.equal('fid' in result.items[0], false);
});

test('user likes and coins read public history by vmid', async () => {
  const calls = [];
  const fake = {
    get: async (url, params, options) => {
      calls.push({ url, params, options });
      if (url.endsWith('/x/space/like/video')) {
        return {
          data: {
            list: [
              {
                bvid: 'BV1like00001',
                title: 'liked',
                duration: 5,
                pubdate: 1700000000,
                owner: { mid: 1, name: 'up' },
                stat: { view: 10 },
              },
            ],
          },
        };
      }
      if (url.endsWith('/x/space/coin/video')) {
        return {
          data: [
            {
              bvid: 'BV1coin00001',
              title: 'coined',
              coins: 2,
              time: 1700000000,
              duration: 6,
              owner: { mid: 2, name: 'up2' },
              stat: { view: 3 },
            },
          ],
        };
      }
      throw new Error(`unexpected ${url}`);
    },
  };

  const likes = await userLikedVideos(fake, { mid: '42' });
  assert.equal(likes.mid, '42');
  assert.equal(likes.total, 1);
  assert.equal(likes.items[0].bvid, 'BV1like00001');
  assert.equal(calls[0].url, 'https://api.bilibili.com/x/space/like/video');
  assert.equal(calls[0].params.vmid, '42');

  const coins = await userCoinedVideos(fake, { mid: '42' });
  assert.equal(coins.items[0].bvid, 'BV1coin00001');
  assert.equal(coins.items[0].coins, 2);
  assert.equal(coins.items[0].coin_time, 1700000000);
  assert.equal(calls[1].params.vmid, '42');

  await assert.rejects(userLikedVideos(fake, {}), /需要提供 mid/);
});

test('list_favorites reads public folders when mid is given', async () => {
  const calls = [];
  const fake = {
    uid: '1',
    get: async (url, params) => {
      calls.push({ url, params });
      return {
        data: {
          count: 1,
          has_more: false,
          list: [{ id: 4312261209, fid: 43122612, title: '默认收藏夹', attr: 0, media_count: 28 }],
        },
      };
    },
  };
  const result = await listFavorites(fake, { mid: '42' });
  assert.equal(calls[0].url, 'https://api.bilibili.com/x/v3/fav/folder/created/list');
  assert.equal(calls[0].params.up_mid, '42');
  assert.equal(calls[0].params.pn, 1);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, '4312261209');
  assert.equal('fid' in result.items[0], false);
  assert.equal(result.has_more, false);
});

test('user history tools require mid and are read-only', () => {
  for (const name of ['user_likes', 'user_coins', 'user_favorite_folders']) {
    const tool = toolMap.get(name);
    assert.ok(tool, `missing tool ${name}`);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.throws(() => validateToolArgs(tool, {}), /缺少必填参数/);
    assert.doesNotThrow(() => validateToolArgs(tool, { mid: '42' }));
  }
  const favorites = toolMap.get('list_favorites');
  assert.doesNotThrow(() => validateToolArgs(favorites, { mid: '42' }));
});

test('post_comment routes image paths to the browser path', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-image-route-'));
  const image = path.join(dir, 'a.png');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await fs.writeFile(image, png);
  try {
    assert.equal(toolMap.has('post_image_comment'), false);
    const result = await runTool('post_comment', {
      video: 'BV1img000001',
      message: '喵',
      image_paths: [image],
      confirm: false,
    });
    assert.equal(result.dry_run, true);
    assert.equal(result.action, 'image_comment');
    assert.equal(result.image_path, image);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('post_image_comment runs through the injected browser runner', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-image-runner-'));
  const image = path.join(dir, 'a.png');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await fs.writeFile(image, png);
  await fs.writeFile(path.join(dir, 'cookies.json'), JSON.stringify({
    version: 1,
    savedAt: new Date().toISOString(),
    source: 'file',
    cookies: { SESSDATA: 's', DedeUserID: '1', bili_jct: 'c', buvid3: 'b', buvid4: 'b4' },
  }));
  const previousConfig = process.env.BILI_CONFIG_DIR;
  const previousCookie = process.env.BILI_COOKIE;
  delete process.env.BILI_COOKIE;
  process.env.BILI_CONFIG_DIR = dir;
  const calls = [];
  const payload = { ok: true, rpid: '123', has_image: true, pictures: [{ img_src: 'https://i0.hdslb.com/x.png' }] };
  const runner = async (args) => {
    calls.push(args);
    if (args[0] === '--version') return { code: 0, stdout: 'agent-browser 0', stderr: '' };
    if (args[0] === 'eval' && args[1] === '--stdin') return { code: 0, stdout: '"started"', stderr: '' };
    if (args[0] === 'eval' && String(args[1]).includes('__biliResult')) {
      return { code: 0, stdout: JSON.stringify(payload), stderr: '' };
    }
    return { code: 0, stdout: '', stderr: '' };
  };
  try {
    const result = await postImageComment({
      video: 'BV1img000001',
      imagePath: image,
      message: '喵',
      confirm: true,
      runner,
    });
    assert.equal(result.rpid, '123');
    assert.equal(result.has_image, true);
    assert.ok(calls.some((args) => args[0] === 'cookies' && args[1] === 'set' && args[2] === 'SESSDATA'));
  } finally {
    if (previousConfig === undefined) delete process.env.BILI_CONFIG_DIR;
    else process.env.BILI_CONFIG_DIR = previousConfig;
    if (previousCookie === undefined) delete process.env.BILI_COOKIE;
    else process.env.BILI_COOKIE = previousCookie;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('search min_play filters low-view results', async () => {
  const fake = {
    getSigned: async () => ({
      data: {
        page: 1,
        numResults: 2,
        result: [
          { bvid: 'BV1a', title: 'zero', play: 0, author: 'a', mid: 1 },
          { bvid: 'BV1b', title: 'popular', play: 5000, author: 'b', mid: 2 },
        ],
      },
    }),
  };
  const result = await search(fake, { keyword: 'x', minPlay: 1000 });
  assert.equal(result.filtered, 1);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].play, 5000);
});

test('reply notifications expose comment rpids', async () => {
  const fake = {
    get: async () => ({
      data: {
        cursor: { is_end: true },
        items: [{
          id: '9001',
          user: { mid: 1, nickname: 'x' },
          item: {
            source_id: 265141324256,
            root_id: 265141324000,
            target_id: 0,
            business_id: 17,
            subject_id: 1073543151725051,
            type: 'reply',
            uri: 'https://www.bilibili.com/opus/1073543151725051921#reply265141324256',
          },
        }],
      },
    }),
  };
  const result = await replyNotifications(fake, { page: 1, ps: 1 });
  assert.equal(result.read_side_effect, true);
  assert.match(result.read_note, /已读/);
  assert.equal(result.items[0].source.rpid, '265141324256');
  assert.equal(result.items[0].source.root_rpid, '265141324000');
  assert.equal(result.items[0].source.target_rpid, null);
  assert.equal(result.items[0].source.subject_id, '1073543151725051');
});

test('popular_list reads the web popular page only', async () => {
  const calls = [];
  const fake = {
    get: async (url, params) => {
      calls.push({ url, params });
      return {
        data: {
          no_more: false,
          list: [
            { bvid: 'BV1webpopular', aid: 117498947046682, title: 'web card', owner: { mid: 7, name: 'up' }, stat: { view: 12 } },
          ],
        },
      };
    },
  };
  const result = await popularList(fake, { page: 2, ps: 5, includeTags: false });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.bilibili.com/x/web-interface/popular');
  assert.equal(calls[0].params.pn, 2);
  assert.equal(calls[0].params.ps, 5);
  assert.equal(result.page, 2);
  assert.equal(result.ps, 5);
  assert.equal(result.items[0].bvid, 'BV1webpopular');
  assert.equal('feed' in result, false);
  assert.equal('personalized' in result, false);
});

test('b23 short links resolve to a video reference and refuse foreign redirects', async () => {
  const fetchImpl = async () => ({
    status: 302,
    headers: new Map([['location', 'https://www.bilibili.com/video/BV1xx411c7mD?share=1']]),
  });
  assert.deepEqual(await resolveShortVideoRef('https://b23.tv/abc', { fetchImpl }), {
    bvid: 'BV1xx411c7mD',
    aid: null,
  });
  assert.equal(await resolveShortVideoRef('https://example.com/video', { fetchImpl }), null);
  let calls = 0;
  const evilFetch = async () => {
    calls += 1;
    return {
      status: 302,
      headers: new Map([['location', 'https://evil.example/steal']]),
    };
  };
  assert.equal(await resolveShortVideoRef('https://b23.tv/evil', { fetchImpl: evilFetch }), null);
  assert.equal(calls, 1);
});

test('buffer responses with JSON errors throw instead of returning bytes', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ code: -352, message: 'risk' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
  try {
    const client = new BiliClient({ cookieHeader: 'SESSDATA=x; DedeUserID=1; buvid3=b' });
    await assert.rejects(
      client.request('https://api.bilibili.com/x/test', {
        method: 'GET',
        responseType: 'buffer',
        retry: 0,
      }),
      (error) => error.code === -352,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test('favorite_video falls back to folder_id when folder_ids is empty', async () => {
  const fake = {
    uid: '42',
    requireLogin() {},
    get: async (url) => {
      if (url.endsWith('/x/web-interface/view')) {
        return {
          data: {
            bvid: 'BV1fav000001',
            aid: 1,
            cid: 2,
            title: 'test',
            owner: { mid: 9, name: 'UP' },
            pages: [{ page: 1, cid: 2, part: 'p1', duration: 60 }],
          },
        };
      }
      if (url.endsWith('/x/web-interface/archive/relation')) {
        return { data: { favorite: false, like: false, coin: 0 } };
      }
      throw new Error(`unexpected call: ${url}`);
    },
  };
  const result = await favoriteVideo(fake, {
    bvid: 'BV1fav000001',
    folderIds: [],
    folderId: '77',
    confirm: false,
  });
  assert.equal(result.dry_run, true);
  assert.deepEqual(result.details.folder_ids, ['77']);
});

const fakeVideoView = {
  data: {
    bvid: 'BV1xx411c7mD',
    aid: 123,
    cid: 456,
    title: 'test',
    duration: 60,
    owner: { mid: 9, name: 'UP' },
    pages: [{ page: 1, cid: 456, part: 'p1', duration: 60 }],
  },
};

const fakeWbiComments = {
  data: {
    cursor: { is_end: true, all_count: 2, pagination_reply: { next_offset: 'next' } },
    replies: [
      { rpid_str: '1', member: { mid: 9, uname: 'UP' }, content: { message: 'hi' }, state: 0 },
      { rpid_str: 'top', member: { mid: 9, uname: 'UP' }, content: { message: 'pinned again' }, state: 0 },
    ],
    top_replies: [
      { rpid_str: 'top', member: { mid: 9, uname: 'UP' }, content: { message: 'pinned' }, state: 0 },
    ],
  },
};

test('protobuf danmaku segments and metadata decode', () => {
  const varint = (value) => {
    let n = BigInt(value);
    const bytes = [];
    do {
      let byte = Number(n & 0x7fn);
      n >>= 7n;
      if (n > 0n) byte |= 0x80;
      bytes.push(byte);
    } while (n > 0n);
    return Buffer.from(bytes);
  };
  const fieldVarint = (field, value) => Buffer.concat([varint((field << 3) | 0), varint(value)]);
  const fieldBytes = (field, buffer) => Buffer.concat([
    varint((field << 3) | 2),
    varint(buffer.length),
    buffer,
  ]);
  const elem = Buffer.concat([
    fieldVarint(1, 123456789n),
    fieldVarint(2, 15000),
    fieldVarint(3, 1),
    fieldVarint(4, 25),
    fieldVarint(5, 16777215),
    fieldBytes(6, Buffer.from('abc')),
    fieldBytes(7, Buffer.from('hello')),
    fieldVarint(8, 1700000000),
    fieldVarint(9, 5),
    fieldVarint(11, 0),
    fieldBytes(12, Buffer.from('123456789')),
    fieldVarint(13, 1),
  ]);
  const boundary = Buffer.concat([
    fieldVarint(1, 123456790n),
    fieldVarint(2, 59960),
    fieldVarint(3, 1),
    fieldVarint(4, 25),
    fieldVarint(5, 16777215),
    fieldBytes(6, Buffer.from('abc')),
    fieldBytes(7, Buffer.from('boundary')),
    fieldVarint(8, 1700000000),
    fieldVarint(9, 5),
    fieldVarint(11, 0),
  ]);
  const segment = Buffer.concat([fieldBytes(1, elem), fieldBytes(1, boundary)]);
  const items = decodeDanmakuSeg(segment);
  assert.equal(items.length, 2);
  assert.equal(items[0].dmid, '123456789');
  assert.equal(items[0].progress, 15);
  assert.equal(items[0].time_text, '0:15.0');
  assert.equal(items[1].progress, 59.96);
  assert.equal(items[1].time_text, '1:00.0');
  assert.equal(items[0].text, 'hello');
  assert.equal(items[0].color, 16777215);
  assert.equal(items[0].mode, 1);
  assert.equal(items[0].pool, 0);
  assert.equal(items[0].attr, 1);

  const segConfig = Buffer.concat([fieldVarint(1, 360000), fieldVarint(2, 3)]);
  const view = Buffer.concat([
    fieldVarint(1, 0),
    fieldBytes(4, segConfig),
    fieldVarint(8, 42),
  ]);
  assert.deepEqual(decodeDanmakuView(view), {
    state: 0,
    count: 42,
    pageSize: 360000,
    total: 3,
  });
});

test('recall_danmaku uses the current v2 recall endpoint', async () => {
  const calls = [];
  const fake = {
    requireLogin() {},
    requireCsrf() {},
    csrf: 'csrf-token',
    get: async () => ({
      data: { bvid: 'BV1recall001', aid: 1, cid: 2, title: 'test', owner: { mid: 9, name: 'UP' } },
    }),
    postForm: async (url, form) => {
      calls.push({ url, form });
      return { code: 0, message: 'OK' };
    },
  };
  const preview = await recallDanmaku(fake, { bvid: 'BV1recall001', dmid: '9' });
  assert.equal(preview.dry_run, true);
  const result = await recallDanmaku(fake, { bvid: 'BV1recall001', dmid: '9', confirm: true });
  assert.equal(result.ok, true);
  assert.equal(calls[0].url, 'https://api.bilibili.com/x/v2/dm/recall');
  assert.deepEqual(calls[0].form, { dmid: '9', cid: '2', type: 1, csrf: 'csrf-token' });
});

test('delete_favorite_folder falls back to folder_id when folder_ids is empty', async () => {
  const fake = {
    uid: '42',
    requireLogin() {},
    get: async () => ({
      data: { list: [{ id: '7', title: 'folder', media_count: 1, attr: 0 }] },
    }),
  };
  const result = await deleteFavoriteFolder(fake, {
    folderIds: [],
    folderId: '7',
    confirm: false,
  });
  assert.equal(result.dry_run, true);
  assert.deepEqual(result.details.folder_ids, ['7']);
  assert.deepEqual(result.details.folders, [{ id: '7', title: 'folder', count: 1 }]);
});

test('post_dynamic video share sends scene 5 and web_repost_src', async () => {
  const calls = [];
  const fake = {
    uid: '42',
    csrf: 'csrf-token',
    requireLogin() {},
    requireCsrf() {},
    clearCache() {},
    get: async () => ({
      data: { bvid: 'BV1share0001', aid: 123, cid: 456, title: 'video', owner: { mid: 9, name: 'UP' } },
    }),
    postJson: async (url, body, options) => {
      calls.push({ url, body, options });
      return { code: 0, message: 'OK', data: { dyn_id_str: '999', dyn_type: 1 } };
    },
  };
  const result = await postDynamic(fake, {
    video: 'BV1share0001',
    text: 'share text',
    confirm: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.action, 'share_video_dynamic');
  assert.equal(result.dynamic_id, '999');
  assert.equal(calls[0].body.dyn_req.scene, 5);
  assert.deepEqual(calls[0].body.web_repost_src.revs_id, { dyn_type: 8, rid: 123 });
  assert.equal(calls[0].body.dyn_req.content.contents[0].raw_text, 'share text');
});

test('post_dynamic appends mentions and preserves inline @ text', async () => {
  const calls = [];
  const fake = {
    uid: '42',
    csrf: 'csrf-token',
    requireLogin() {},
    requireCsrf() {},
    clearCache() {},
    getSigned: async (_url, params) => {
      calls.push({ kind: 'user', mid: String(params.mid) });
      return { data: { mid: Number(params.mid), name: '汐儿不是鱼' } };
    },
    get: async () => {
      throw new Error('optional relation endpoint unavailable');
    },
    postJson: async (url, body, options) => {
      calls.push({ kind: 'post', url, body, options });
      return { code: 0, message: 'OK', data: { dyn_id_str: '999', dyn_type: 2 } };
    },
  };

  const appended = await postDynamic(fake, {
    text: '测试动态',
    mentionUserIds: ['3747573468761409'],
    confirm: true,
  });
  const firstPost = calls.find((call) => call.kind === 'post');
  assert.deepEqual(firstPost.body.dyn_req.content.contents, [
    { raw_text: '测试动态 ', type: 1, biz_id: '' },
    { raw_text: '@汐儿不是鱼', type: 2, biz_id: '3747573468761409' },
    { raw_text: ' ', type: 1, biz_id: '' },
  ]);
  assert.equal(firstPost.options.referer, 'https://t.bilibili.com/');
  assert.deepEqual(appended.mentions, [{ mid: '3747573468761409', name: '汐儿不是鱼' }]);

  calls.length = 0;
  await postDynamic(fake, {
    text: 'hi @汐儿不是鱼 there',
    mentionUserIds: ['3747573468761409'],
    confirm: true,
  });
  const inlinePost = calls.find((call) => call.kind === 'post');
  assert.deepEqual(inlinePost.body.dyn_req.content.contents, [
    { raw_text: 'hi ', type: 1, biz_id: '' },
    { raw_text: '@汐儿不是鱼', type: 2, biz_id: '3747573468761409' },
    { raw_text: ' there', type: 1, biz_id: '' },
  ]);
});

test('post_dynamic mention dry-run does not resolve users and caps at 10', async () => {
  let networkCalls = 0;
  const fake = {
    uid: '42',
    requireLogin() {},
    getSigned: async () => {
      networkCalls += 1;
      throw new Error('should not resolve users during dry-run');
    },
    postJson: async () => {
      networkCalls += 1;
      throw new Error('should not post during dry-run');
    },
  };
  const preview = await postDynamic(fake, {
    text: '测试动态',
    mentionUserIds: ['3747573468761409'],
  });
  assert.equal(preview.dry_run, true);
  assert.deepEqual(preview.details.mention_user_ids, ['3747573468761409']);
  assert.equal(networkCalls, 0);

  await assert.rejects(
    postDynamic(fake, {
      text: 'too many',
      mentionUserIds: Array.from({ length: 11 }, (_, index) => String(100 + index)),
    }),
    /最多 @ 10 个用户/,
  );
});

test('post_comment top-level reply keeps user text unchanged', async () => {
  const { fake, calls } = commentReplyFake();
  const result = await postComment(fake, {
    dynamicId: REPLY_DYNAMIC_ID,
    message: '顶层原文',
    root: REPLY_ROOT_RPID,
    parent: REPLY_ROOT_RPID,
    confirm: true,
  });
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.threads, 0);
  assert.equal(calls.posts[0].signed, true);
  assert.equal(calls.posts[0].form.message, '顶层原文');
  assert.equal(calls.posts[0].form.root, REPLY_ROOT_RPID);
  assert.equal(calls.posts[0].form.parent, REPLY_ROOT_RPID);
  assert.equal(calls.posts[0].form.at_name_to_mid, '{}');
  assert.equal(result.reply_to, undefined);
});

test('post_comment nested reply prefixes the parent author', async () => {
  const { fake, calls } = commentReplyFake();
  const result = await postComment(fake, {
    dynamicId: REPLY_DYNAMIC_ID,
    message: '嵌套原文',
    root: REPLY_ROOT_RPID,
    parent: REPLY_NESTED_RPID,
    confirm: true,
  });
  assert.equal(calls.threads, 1);
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.posts[0].signed, true);
  assert.equal(calls.posts[0].form.message, '回复 @汐儿不是鱼 : 嵌套原文');
  assert.equal(calls.posts[0].form.root, REPLY_ROOT_RPID);
  assert.equal(calls.posts[0].form.parent, REPLY_NESTED_RPID);
  assert.equal(calls.posts[0].form.at_name_to_mid, '{}');
  assert.equal(result.reply_to, '汐儿不是鱼');
});

test('video comments use the WBI cursor endpoint', async () => {
  const getCalls = [];
  const fake = {
    get: async (url) => {
      getCalls.push(url);
      if (url.endsWith('/x/web-interface/view')) return fakeVideoView;
      throw new Error(`unexpected legacy call: ${url}`);
    },
    getSigned: async (url) => {
      if (url.endsWith('/x/v2/reply/wbi/main')) return fakeWbiComments;
      throw new Error(`unexpected endpoint: ${url}`);
    },
    clearCache() {},
  };
  const result = await listComments(fake, { bvid: 'BV1xx411c7mD', ps: 5 });
  assert.equal(result.source, 'x/v2/reply/wbi/main');
  assert.equal(result.page_size, 20);
  assert.equal(getCalls.some((url) => url.endsWith('/x/v2/reply')), false);
  assert.equal(result.replies.length, 1);
  assert.equal(result.replies[0].is_up, true);
  assert.equal(result.replies[0].is_top, false);
  assert.equal(result.replies.some((reply) => reply.rpid === 'top'), false);
  assert.equal(result.top_replies.length, 1);
  assert.equal(result.top_replies[0].is_top, true);
  assert.equal(result.total, 2);
});

test('auth_status refreshes bili_ticket with the browser signature', async () => {
  const client = new BiliClient({
    cookieHeader: 'SESSDATA=session; DedeUserID=42; bili_jct=csrf-token',
  });
  const calls = [];
  client.request = async (url, options) => {
    calls.push({ url, options });
    return {
      code: 0,
      data: {
        ticket: 'header.payload.signature',
        created_at: 1700000000,
        ttl: 259200,
      },
    };
  };
  const refreshed = await client.refreshBiliTicket({ now: 1700000000000 });
  assert.equal(calls[0].url, 'https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.params.key_id, 'ec02');
  assert.equal(calls[0].options.params['context[ts]'], '1700000000');
  assert.equal(calls[0].options.params.csrf, 'csrf-token');
  assert.equal(
    calls[0].options.params.hexsign,
    'bb79f0d980ffbb51597aa1a3e8b55603025cc1322ac766f4c1a98852e6182514',
  );
  assert.equal(client.cookies.bili_ticket, 'header.payload.signature');
  assert.equal(client.cookies.bili_ticket_expires, '1700259200');
  assert.equal(refreshed.expires_at, new Date(1700259200 * 1000).toISOString());
});

test('auth_status returns ticket metadata without cookie values', async () => {
  const client = {
    get: async (url) => {
      if (url.endsWith('/x/web-interface/nav')) {
        return { code: 0, data: { isLogin: true, uname: 'tester', mid: 42 } };
      }
      return { code: 0, data: {} };
    },
    refreshBiliTicket: async () => ({
      cookies: { bili_ticket: 'ticket', bili_ticket_expires: '1700259200' },
      expires_at: '2023-11-17T22:13:20.000Z',
    }),
  };
  const status = await authStatus(client);
  assert.equal(status.is_login, true);
  assert.equal(status.cookie_update.cookies, undefined);
  assert.equal(status.cookie_update.expires_at, '2023-11-17T22:13:20.000Z');
  assert.match(status.cookie_update_hint, /静默写回/);
  assert.equal(status.cookie_update_error, undefined);
});

test('auth_status skips ticket refresh while the stored ticket is fresh', async () => {
  let refreshCalls = 0;
  const client = {
    cookies: {
      bili_ticket: 'cached-ticket',
      bili_ticket_expires: String(Math.floor(Date.now() / 1000) + 3600),
    },
    get: async (url) => {
      if (url.endsWith('/x/web-interface/nav')) {
        return { code: 0, data: { isLogin: true, uname: 'tester', mid: 42 } };
      }
      return { code: 0, data: {} };
    },
    refreshBiliTicket: async () => {
      refreshCalls += 1;
      return { expires_at: '2026-11-15T00:00:00.000Z' };
    },
  };
  const status = await authStatus(client);
  assert.equal(refreshCalls, 0);
  assert.equal(status.is_login, true);
  assert.equal(status.cookie_update, undefined);
});

test('auth_status keeps working when ticket refresh fails', async () => {
  const client = {
    get: async (url) => {
      if (url.endsWith('/x/web-interface/nav')) {
        return { code: 0, data: { isLogin: true, uname: 'tester', mid: 42 } };
      }
      return { code: 0, data: {} };
    },
    refreshBiliTicket: async () => {
      throw new Error('network down');
    },
  };
  const status = await authStatus(client);
  assert.equal(status.is_login, true);
  assert.equal(status.cookie_update, undefined);
  assert.match(status.cookie_update_error, /network down/);
});

test('agent-browser cookie export filters unsafe values', () => {
  const raw = [
    'SESSDATA=abc%2C123%2Cxyz',
    'bili_jct=deadbeef',
    'bmg_af_sc={"none":{"on":1,"def":"i1.hdslb.com"}}',
    'buvid4=ABC++/DEF-123',
    "rpdid=|(YuuJ~|llR0J'u~mRRm~R|m",
    'bad name=value',
    'empty=',
    '',
    'malformed',
  ].join('\r\n');
  const { cookies, skipped } = parseAgentBrowserCookies(raw);
  assert.equal(cookies.SESSDATA, 'abc%2C123%2Cxyz');
  assert.equal(cookies.bili_jct, 'deadbeef');
  assert.equal(cookies.buvid4, 'ABC++/DEF-123');
  assert.equal(cookies.rpdid, "|(YuuJ~|llR0J'u~mRRm~R|m");
  assert.equal(cookies.bmg_af_sc, undefined);
  assert.equal(cookies['bad name'], undefined);
  assert.equal(cookies.empty, undefined);
  assert.ok(skipped.some((item) => item.name === 'bmg_af_sc' && item.reason === 'unsafe_value'));
  assert.ok(skipped.some((item) => item.name === 'bad name' && item.reason === 'invalid_name'));
  assert.ok(skipped.some((item) => item.name === 'empty' && item.reason === 'empty_value'));
  assert.ok(skipped.some((item) => item.reason === 'malformed' && item.line > 0));
});

test('image downloads are restricted to B站 https CDN hosts', () => {
  assert.equal(isAllowedImageUrl('https://i0.hdslb.com/bfs/a.jpg'), true);
  assert.equal(isAllowedImageUrl('https://archive.biliimg.com/bfs/a.png'), true);
  assert.equal(isAllowedImageUrl('http://i0.hdslb.com/bfs/a.jpg'), false);
  assert.equal(isAllowedImageUrl('https://evilhdslb.com/a.jpg'), false);
  assert.equal(isAllowedImageUrl('https://i0.hdslb.com.evil.com/a.jpg'), false);
  assert.equal(isAllowedImageUrl('https://example.com/a.jpg'), false);
  assert.equal(isAllowedImageUrl('not a url'), false);
});

test('image download saves allowed images and reports failures per url', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-images-'));
  const previous = process.env.BILI_CACHE_DIR;
  process.env.BILI_CACHE_DIR = dir;
  try {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      if (String(url).includes('/redirect')) {
        return new Response(null, { status: 302, headers: { location: 'https://evil.example/x.png' } });
      }
      if (String(url).includes('/missing')) return new Response('nope', { status: 404 });
      return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
    };
    const result = await downloadImages({
      urls: [
        'https://i0.hdslb.com/bfs/ok.png',
        'https://i0.hdslb.com/bfs/missing.png',
        'https://evil.example/x.png',
        'https://i0.hdslb.com/bfs/redirect.png',
      ],
      fetchImpl,
    });
    assert.equal(result.count, 1);
    assert.equal(result.saved[0].content_type, 'image/png');
    assert.equal(result.failed.length, 3);
    assert.ok(result.failed.some((item) => /只允许 https/.test(item.error)));
    assert.ok(result.failed.some((item) => /HTTP 404/.test(item.error)));
    assert.ok(result.failed.some((item) => /不允许的图片地址/.test(item.error)));
    assert.equal(calls.includes('https://evil.example/x.png'), false);
    const stat = await fs.stat(result.saved[0].path);
    assert.equal(stat.size, png.length);

    const again = await downloadImages({ urls: ['https://i0.hdslb.com/bfs/ok.png'], fetchImpl });
    assert.equal(again.saved[0].cached, true);
    assert.equal(calls.filter((url) => url.endsWith('/ok.png')).length, 1);
  } finally {
    if (previous === undefined) delete process.env.BILI_CACHE_DIR;
    else process.env.BILI_CACHE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('image download can inline image data within budget', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-images-'));
  const previous = process.env.BILI_CACHE_DIR;
  process.env.BILI_CACHE_DIR = dir;
  try {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const result = await downloadImages({
      urls: ['https://i0.hdslb.com/bfs/inline.png'],
      includeImageData: true,
      fetchImpl: async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }),
    });
    assert.equal(result.image_data_count, 1);
    assert.equal(result.__images.length, 1);
    assert.equal(result.__images[0].mimeType, 'image/png');
    assert.equal(result.__images[0].data, png.toString('base64'));
  } finally {
    if (previous === undefined) delete process.env.BILI_CACHE_DIR;
    else process.env.BILI_CACHE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('image cache pruning removes expired files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-images-'));
  const previous = process.env.BILI_CACHE_DIR;
  process.env.BILI_CACHE_DIR = dir;
  try {
    const images = path.join(dir, 'images');
    await fs.mkdir(images, { recursive: true });
    const oldFile = path.join(images, 'old.jpg');
    const freshFile = path.join(images, 'fresh.jpg');
    await fs.writeFile(oldFile, Buffer.alloc(10));
    await fs.writeFile(freshFile, Buffer.alloc(10));
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await fs.utimes(oldFile, old, old);
    const result = await pruneImageCache();
    assert.equal(result.removed, 1);
    await assert.rejects(fs.stat(oldFile));
    await fs.stat(freshFile);
  } finally {
    if (previous === undefined) delete process.env.BILI_CACHE_DIR;
    else process.env.BILI_CACHE_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('image_download tool requires 1-9 urls', () => {
  const tool = toolMap.get('image_download');
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.throws(() => validateToolArgs(tool, {}), /缺少必填参数/);
  assert.doesNotThrow(() => validateToolArgs(tool, { urls: ['https://i0.hdslb.com/a.png'] }));
  assert.throws(() => validateToolArgs(tool, { urls: [] }), /至少需要 1 项/);
  assert.throws(
    () => validateToolArgs(tool, { urls: Array.from({ length: 10 }, (_, index) => `https://i0.hdslb.com/${index}.png`) }),
    /最多 9 项/,
  );
});
