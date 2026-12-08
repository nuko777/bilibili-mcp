import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { paths } from '../core/config.mjs';

const IMAGE_HOSTS = ['hdslb.com', 'biliimg.com'];
const ANY_IMAGE_EXT = ['jpg', 'png', 'webp', 'gif', 'avif'];
const MIME_EXT = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
]);
const EXT_MIME = new Map([
  ['jpg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['avif', 'image/avif'],
]);

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

export const IMAGE_LIMITS = Object.freeze({
  maxImages: 9,
  maxImageBytes: 20 * 1024 * 1024,
  requestTimeoutMs: 15_000,
  maxRedirects: 3,
  cacheTtlMs: 7 * 24 * 60 * 60 * 1000,
  cacheMaxFiles: 500,
  cacheMaxBytes: 200 * 1024 * 1024,
});

const INLINE_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const INLINE_MAX_TOTAL_BYTES = 9 * 1024 * 1024;

function imageCacheDir() {
  return paths().imagesDir;
}

function imageHostAllowed(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return IMAGE_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export function isAllowedImageUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return false;
  }
  return url.protocol === 'https:' && imageHostAllowed(url.hostname);
}

async function fetchImage(url, fetchImpl) {
  let current = url;
  for (let hop = 0; hop <= IMAGE_LIMITS.maxRedirects; hop += 1) {
    if (!isAllowedImageUrl(current)) throw new Error(`不允许的图片地址：${current}`);
    const response = await fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'user-agent': DEFAULT_UA,
        referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(IMAGE_LIMITS.requestTimeoutMs),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error('图片重定向缺少 Location');
      current = new URL(location, current).toString();
      continue;
    }
    if (!response.ok) throw new Error(`图片下载失败：HTTP ${response.status}`);
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = MIME_EXT.get(contentType);
    if (!ext) throw new Error(`不支持的图片类型：${contentType || 'unknown'}`);
    const declared = Number(response.headers.get('content-length')) || 0;
    if (declared > IMAGE_LIMITS.maxImageBytes) throw new Error('图片超过 20MB 上限');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > IMAGE_LIMITS.maxImageBytes) throw new Error('图片超过 20MB 上限');
    return { buffer, contentType, ext };
  }
  throw new Error('图片重定向次数过多');
}

async function existingImage(hash) {
  for (const ext of ANY_IMAGE_EXT) {
    const file = path.join(imageCacheDir(), `${hash}.${ext}`);
    try {
      const stat = await fs.stat(file);
      if (stat.isFile()) return { path: file, bytes: stat.size, contentType: EXT_MIME.get(ext) };
    } catch {
      // try the next extension
    }
  }
  return null;
}

async function saveImage(url, fetchImpl) {
  const hash = crypto.createHash('sha1').update(url).digest('hex');
  const cached = await existingImage(hash);
  if (cached) {
    return { url, path: cached.path, bytes: cached.bytes, content_type: cached.contentType, cached: true };
  }
  const { buffer, contentType, ext } = await fetchImage(url, fetchImpl);
  const dir = imageCacheDir();
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${hash}.${ext}`);
  try {
    await fs.writeFile(file, buffer, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = await fs.stat(file);
  return { url, path: file, bytes: stat.size, content_type: contentType, cached: false };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

export async function pruneImageCache({ now = Date.now() } = {}) {
  const dir = imageCacheDir();
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return { removed: 0 };
  }
  const kept = [];
  let removed = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (now - stat.mtimeMs > IMAGE_LIMITS.cacheTtlMs) {
      try {
        await fs.unlink(file);
        removed += 1;
      } catch {
        // best effort
      }
      continue;
    }
    kept.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
  }
  kept.sort((left, right) => left.mtimeMs - right.mtimeMs);
  let total = kept.reduce((sum, item) => sum + item.size, 0);
  while (kept.length > IMAGE_LIMITS.cacheMaxFiles || total > IMAGE_LIMITS.cacheMaxBytes) {
    const oldest = kept.shift();
    if (!oldest) break;
    try {
      await fs.unlink(oldest.file);
      removed += 1;
      total -= oldest.size;
    } catch {
      // best effort
    }
  }
  return { removed };
}

export async function downloadImages({ urls = [], includeImageData = false, fetchImpl = globalThis.fetch } = {}) {
  const requested = (Array.isArray(urls) ? urls : [urls])
    .filter((url) => typeof url === 'string' && url.trim())
    .slice(0, IMAGE_LIMITS.maxImages)
    .map((url) => url.trim());

  const results = await mapLimit(requested, 3, async (url) => {
    if (!isAllowedImageUrl(url)) {
      return {
        ok: false,
        url,
        error: '只允许 https 的 B站图床地址（*.hdslb.com / *.biliimg.com）',
      };
    }
    try {
      return { ok: true, value: await saveImage(url, fetchImpl) };
    } catch (error) {
      return { ok: false, url, error: error.message };
    }
  });

  const saved = [];
  const failed = [];
  const images = [];
  let inlineTotal = 0;
  for (const result of results) {
    if (!result) continue;
    if (!result.ok) {
      failed.push({ url: result.url, error: result.error });
      continue;
    }
    saved.push(result.value);
    if (!includeImageData) continue;
    try {
      const data = await fs.readFile(result.value.path);
      if (data.length > INLINE_MAX_IMAGE_BYTES || inlineTotal + data.length > INLINE_MAX_TOTAL_BYTES) continue;
      inlineTotal += data.length;
      images.push({
        type: 'image',
        data: data.toString('base64'),
        mimeType: result.value.content_type,
        name: path.basename(result.value.path),
      });
    } catch {
      // path metadata is still returned
    }
  }

  await pruneImageCache().catch(() => {});

  return {
    cache_dir: imageCacheDir(),
    count: saved.length,
    saved,
    failed,
    include_image_data: Boolean(includeImageData),
    ...(includeImageData ? { image_data_count: images.length } : {}),
    ...(images.length ? { __images: images } : {}),
  };
}
