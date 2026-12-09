import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BiliError } from '../core/errors.mjs';
import { resolveBootstrapCookies } from '../core/config.mjs';
import { parseCookieHeader, LOGIN_COOKIE_NAMES } from '../core/cookies.mjs';
import { resolveAgentBrowserBinary, runAgentBrowser } from '../core/agent-browser.mjs';

/**
 * Publish an image comment through the external agent-browser CLI. Pure API
 * image comments are hidden by Bilibili, so the web page path is required.
 */
const PAGE_SCRIPT_SOURCE = readFileSync(new URL('./page-scripts/bili-image-comment.js', import.meta.url), 'utf8');
const IMAGE_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
};
const DEFAULT_TIMEOUT_MS = 120_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeTargetUrl(value) {
  const input = String(value || '').trim();
  if (/^BV[0-9A-Za-z]{10}$/i.test(input)) return `https://www.bilibili.com/video/${input}/`;
  if (/^av\d+$/i.test(input)) return `https://www.bilibili.com/video/${input}/`;
  if (/^\d+$/.test(input)) return `https://www.bilibili.com/opus/${input}`;
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new BiliError(`无法识别的地址：${input}`, { code: -400 });
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new BiliError('地址必须是 http(s) URL', { code: -400 });
  return url.toString();
}

async function ensureAgentBrowser(run, bin) {
  await run(['--version'], { bin, timeoutMs: 15_000 });
}

async function loadLoginCookies() {
  const bootstrap = await resolveBootstrapCookies();
  const cookies = parseCookieHeader(bootstrap.cookieHeader);
  const selected = {};
  for (const name of LOGIN_COOKIE_NAMES) {
    if (cookies[name]) selected[name] = cookies[name];
  }
  if (!selected.SESSDATA || !selected.DedeUserID) {
    throw new BiliError('未登录或 Cookie 不完整', { code: -400, hint: '先调用 login_qr 扫码登录。' });
  }
  return selected;
}

async function injectCookies(run, bin, cookies, timeoutMs = 20_000) {
  await run(['open'], { bin, timeoutMs: 30_000, retries: 1 });
  for (const name of Object.keys(cookies)) {
    const args = ['cookies', 'set', name, cookies[name], '--domain', '.bilibili.com', '--path', '/', '--secure'];
    if (name === 'SESSDATA') args.push('--http-only');
    await run(args, { bin, timeoutMs });
  }
}

async function navigate(run, bin, url, timeoutMs) {
  await run(['open', url], { bin, timeoutMs, retries: 1 });
  await sleep(1200);
}

function parseEvalResult(stdout) {
  const text = String(stdout || '').replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (!text) return null;
  const candidates = [text];
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((index) => index >= 0);
  if (starts.length) candidates.push(text.slice(Math.min(...starts)));
  for (const candidate of candidates) {
    try {
      let value = JSON.parse(candidate);
      if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { /* keep string */ }
      }
      return value;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

async function evalExpression(run, bin, expression, { timeoutMs = 30_000, retries = 0 } = {}) {
  const result = await run(['eval', expression], { bin, timeoutMs, retries });
  return parseEvalResult(result.stdout);
}

async function validateImage(imagePath) {
  const ext = path.extname(imagePath).toLowerCase();
  const imageType = IMAGE_TYPES[ext];
  if (!imageType) throw new BiliError(`不支持的图片格式：${ext || '(无扩展名)'}`, { code: -400, hint: '仅支持 jpg/jpeg/png/gif。' });
  const stat = await fs.stat(imagePath).catch(() => null);
  if (!stat?.isFile()) throw new BiliError(`图片不存在或不是文件：${imagePath}`, { code: -400 });
  if (stat.size > 20 * 1024 * 1024) throw new BiliError('图片超过 20MB', { code: -400, hint: '先压缩图片。' });
  return { imageType };
}

async function loadImage(imagePath) {
  const { imageType } = await validateImage(imagePath);
  const data = await fs.readFile(imagePath);
  return { imageBase64: data.toString('base64'), imageName: path.basename(imagePath), imageType };
}

async function evalInPage(run, bin, script, timeoutMs) {
  await run(['eval', '--stdin'], { bin, input: script, timeoutMs });
}

export async function postImageComment({ video, dynamicId, imagePath, message, confirm = false, runner = runAgentBrowser } = {}) {
  const text = String(message ?? '').trim();
  if (!text) throw new BiliError('评论内容不能为空', { code: -400 });
  if (text.length > 1000) throw new BiliError('评论内容过长（最多 1000 字）', { code: -400 });
  const image = String(imagePath ?? '').trim();
  if (!image) throw new BiliError('需要提供 image_path', { code: -400 });
  if (Boolean(video) === Boolean(dynamicId)) throw new BiliError('video 与 dynamic_id 二选一', { code: -400 });
  if (dynamicId && !/^\d+$/.test(String(dynamicId).trim())) throw new BiliError('dynamic_id 必须是数字 ID', { code: -400 });

  const url = dynamicId
    ? `https://www.bilibili.com/opus/${String(dynamicId).trim()}`
    : normalizeTargetUrl(video);
  await validateImage(image);
  if (!confirm) {
    return {
      ok: true,
      dry_run: true,
      action: 'image_comment',
      target: url,
      image_path: image,
      message: text,
      hint: '图片评论通过 agent-browser 浏览器发布；确认后设 confirm=true。',
    };
  }

  const bin = resolveAgentBrowserBinary();
  await ensureAgentBrowser(runner, bin);
  const cookies = await loadLoginCookies();
  await injectCookies(runner, bin, cookies);
  await navigate(runner, bin, url, 45_000);
  const loaded = await loadImage(image);
  const payload = {
    text,
    imageBase64: loaded.imageBase64,
    imageName: loaded.imageName,
    imageType: loaded.imageType,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };
  const script = `${PAGE_SCRIPT_SOURCE}
window.__biliResult = null;
window.postBiliImageComment(${JSON.stringify(payload)})
  .then((result) => { window.__biliResult = result; })
  .catch((error) => { window.__biliResult = { ok: false, error: String(error && error.message ? error.message : error) }; });
'started';`;
  await evalInPage(runner, bin, script, DEFAULT_TIMEOUT_MS + 30_000);

  const deadline = Date.now() + DEFAULT_TIMEOUT_MS + 30_000;
  let result = null;
  while (Date.now() < deadline) {
    const current = await evalExpression(runner, bin, 'window.__biliResult ? JSON.stringify(window.__biliResult) : ""', {
      timeoutMs: 15_000,
      retries: 1,
    });
    if (current && typeof current === 'object') {
      result = current;
      break;
    }
    await sleep(1200);
  }
  if (!result) {
    throw new BiliError('等待图片评论结果超时', { code: -400, hint: '评论可能已发出，先查评论列表，不要直接重试。' });
  }
  const hasImage = result.has_image === true || (Array.isArray(result.pictures) && result.pictures.length > 0);
  if (result.ok === false) {
    return {
      ...result,
      has_image: hasImage,
      hint: result.note || '评论可能已发出但图片未确认，先查评论列表，不要直接重试。',
    };
  }
  return { ...result, has_image: hasImage };
}
