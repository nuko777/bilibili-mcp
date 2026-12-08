import { safeArray, toHttps } from '../core/format.mjs';

function normalizeFolder(folder) {
  const attr = Number(folder.attr ?? folder.privacy ?? 0);
  return {
    // Only `id` (media_id) is usable as folder_id. The legacy `fid` is a
    // short id from the old web UI: it is not accepted by the fav APIs and
    // happens to collide with other users' media_id, so it is not exposed.
    id: String(folder.id || ''),
    title: folder.title || '',
    count: folder.media_count ?? folder.count ?? 0,
    // Bilibili's folder attr is a bitmask; bit0 is the private flag.
    privacy: Number.isFinite(attr) ? attr & 1 : 0,
    attr: Number.isFinite(attr) ? attr : null,
    cover: toHttps(folder.cover || ''),
    intro: folder.intro || '',
    ctime: folder.ctime || 0,
    mtime: folder.mtime || 0,
  };
}

export async function listFavoriteFolders(client, { mid, cacheTtl = 60_000 } = {}) {
  const upMid = String(mid || client.uid);
  if (!upMid) throw new Error('需要 mid 或已登录账号');
  const json = await client.get(
    'https://api.bilibili.com/x/v3/fav/folder/created/list-all',
    { up_mid: upMid, type: 2, rid: 0 },
    { cacheTtl },
  );
  return {
    mid: upMid,
    total: safeArray(json.data?.list).length,
    items: safeArray(json.data?.list).map(normalizeFolder),
  };
}

export async function listPublicFavoriteFolders(client, { mid, page = 1, ps = 20 } = {}) {
  if (!mid) throw new Error('需要提供 mid');
  const pn = Math.max(1, Number(page) || 1);
  const size = Math.max(1, Math.min(Number(ps) || 20, 40));
  const json = await client.get(
    'https://api.bilibili.com/x/v3/fav/folder/created/list',
    { up_mid: String(mid), pn, ps: size },
    { cacheTtl: 60_000 },
  );
  return {
    mid: String(mid),
    page: pn,
    total: Number(json.data?.count) || safeArray(json.data?.list).length,
    has_more: Boolean(json.data?.has_more),
    items: safeArray(json.data?.list).map(normalizeFolder),
  };
}

function normalizeMedia(media) {
  const bvid = media.bvid || media.bv_id || '';
  return {
    id: String(media.id || ''),
    bvid: String(bvid),
    title: media.title || '',
    url: bvid ? `https://www.bilibili.com/video/${bvid}` : '',
    cover: toHttps(media.cover || media.pic || ''),
    duration: media.duration || 0,
    intro: (media.intro || media.desc || '').slice(0, 300),
    type: media.type,
    upper: media.upper
      ? { mid: String(media.upper.mid || ''), name: media.upper.name || '', face: toHttps(media.upper.face || '') }
      : null,
    cnt_info: media.cnt_info || null,
    fav_time: media.fav_time || media.ctime || 0,
    fav_time_text: media.fav_time_text || '',
    attr: media.attr ?? null,
  };
}

export async function listFavorites(client, { folderId, mid, page = 1, ps = 20, keyword = '', order = 'mtime' } = {}) {
  if (!folderId) {
    if (mid) return listPublicFavoriteFolders(client, { mid, page, ps });
    return listFavoriteFolders(client);
  }
  const json = await client.get(
    'https://api.bilibili.com/x/v3/fav/resource/list',
    {
      media_id: String(folderId),
      pn: Math.max(1, Number(page) || 1),
      ps: Math.max(1, Math.min(Number(ps) || 20, 40)),
      keyword,
      order,
      type: 0,
      tid: 0,
      platform: 'web',
    },
    { cacheTtl: 30_000 },
  );
  const info = json.data?.info;
  return {
    folder: info ? normalizeFolder(info) : { id: String(folderId) },
    page: json.data?.page || page,
    total: info?.media_count ?? safeArray(json.data?.medias).length,
    has_more: Boolean(json.data?.has_more),
    items: safeArray(json.data?.medias).map(normalizeMedia),
  };
}
