import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BiliError } from '../core/errors.mjs';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 25 * 1024 * 1024;

export async function assertImageBatch(paths) {
  let total = 0;
  for (const filePath of paths) {
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile()) throw new BiliError(`图片不存在或不是文件：${filePath}`, { code: -400 });
    if (stat.size > MAX_IMAGE_BYTES) {
      throw new BiliError(`单张图片过大（${(stat.size / 1024 / 1024).toFixed(1)}MB），上限 10MB`, { code: -400 });
    }
    total += stat.size;
  }
  if (total > MAX_TOTAL_IMAGE_BYTES) {
    throw new BiliError(`图片总量过大（${(total / 1024 / 1024).toFixed(1)}MB），单次上限 25MB`, { code: -400 });
  }
}

export async function uploadBfsImage(client, filePath, { referer = 'https://t.bilibili.com/', biz = 'new_dyn', category = 'daily' } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.gif'].includes(ext)) {
    throw new BiliError(`不支持的图片格式：${ext || '(无扩展名)'}`, {
      code: -400,
      hint: '仅支持 jpg / jpeg / png / gif。',
    });
  }
  const stat = await fs.stat(filePath).catch(() => null);
  if (!stat?.isFile()) throw new BiliError(`图片不存在或不是文件：${filePath}`, { code: -400 });
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new BiliError(`图片过大（${(stat.size / 1024 / 1024).toFixed(1)}MB），上限 10MB`, { code: -400 });
  }
  const data = await fs.readFile(filePath);
  const isPng = data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const isGif = data.subarray(0, 6).toString('ascii') === 'GIF87a' || data.subarray(0, 6).toString('ascii') === 'GIF89a';
  if ((ext === '.png' && !isPng) || (['.jpg', '.jpeg'].includes(ext) && !isJpeg) || (ext === '.gif' && !isGif)) {
    throw new BiliError('图片内容与扩展名不匹配', { code: -400, hint: '请提供真实的 PNG/JPEG/GIF 文件。' });
  }
  const mime = ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
  const safeName =
    path.basename(filePath).replace(/[^\w.\-]+/g, '_').replace(/["\r\n]/g, '_').slice(-120) || 'image';
  // Build multipart manually. Node's FormData/undici uses chunked encoding here, which
  // Bilibili's upload CSRF parser rejects with -111; an explicit Content-Length works.
  const boundary = `----WebKitFormBoundary${crypto.randomBytes(8).toString('hex')}`;
  const parts = [];
  const push = (value) => parts.push(Buffer.from(value));
  push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file_up"; filename="${safeName}"\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  parts.push(data);
  push('\r\n');
  for (const [name, value] of [
    ['biz', biz],
    ['category', category],
    ['csrf', client.csrf],
  ]) {
    push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  }
  push(`--${boundary}--\r\n`);
  const body = Buffer.concat(parts);
  const result = await client.request('https://api.bilibili.com/x/dynamic/feed/draw/upload_bfs', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(body.length),
    },
    referer,
    retry: 0,
  });
  const image = result.data;
  if (!image?.image_url) throw new BiliError('图片上传失败', { endpoint: 'upload_bfs', details: result });
  return {
    img_src: image.image_url,
    img_width: image.image_width,
    img_height: image.image_height,
    img_size: image.img_size,
    ai_gen_pic: Number(image.ai_gen_pic) || 0,
  };
}
