import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BiliError } from '../core/errors.mjs';
import { resolveBootstrapCookies } from '../core/config.mjs';
import { parseCookieHeader, LOGIN_COOKIE_NAMES } from '../core/cookies.mjs';
import { resolveAgentBrowserBinary } from '../core/agent-browser.mjs';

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

function run(bin, args, { input = null, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new BiliError('agent-browser 命令超时', { code: -400, hint: args.slice(0, 3).join(' ') }));
    }, timeoutMs);
    const append = (current, chunk) => {
      const next = current + chunk.toString();
      return next.length > 2 * 1024 * 1024 ? next.slice(-1_000_000) : next;
    };
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new BiliError('无法运行 agent-browser', { code: -400, hint: error.message }));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input ?? '');
  });
}

async function agentBrowser(bin, args, options = {}, { retries = 0 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    last = await run(bin, args, { input: options.input, timeoutMs: options.timeoutMs });
    const combined = `${last.stdout}\n${last.stderr}`;
    const retryable = last.code !== 0 && /Resource temporarily unavailable|temporarily unavailable|timed out|timeout/i.test(combined);
    if (!retryable || attempt === retries) return last;
    await sleep(1200 * (attempt + 1));
  }
  return last;
}

async function ensureAgentBrowser(bin) {
  const result = await agentBrowser(bin, ['--version'], { timeoutMs: 15_000 });
  if (result.code !== 0) {
    throw new BiliError('无法运行 agent-browser', {
      code: -400,
      hint: `${(result.stderr || result.stdout).trim().slice(0, 200)}；先 npm i -g agent-browser 或设置 AGENT_BROWSER_BIN。`,
    });
  }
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

async function injectCookies(bin, cookies, timeoutMs = 20_000) {
  const names = Object.keys(cookies);
  const opened = await agentBrowser(bin, ['open'], { timeoutMs: 30_000 }, { retries: 1 });
  if (opened.code !== 0) {
    throw new BiliError('agent-browser 打开页面失败', {
      code: -400,
      hint: (opened.stderr || opened.stdout).trim().slice(0, 300),
    });
  }
  for (const name of names) {
    const args = ['cookies', 'set', name, cookies[name], '--domain', '.bilibili.com', '--path', '/', '--secure'];
    if (name === 'SESSDATA') args.push('--http-only');
    const result = await agentBrowser(bin, args, { timeoutMs });
    if (result.code !== 0) {
      throw new BiliError(`写入 Cookie 失败：${name}`, {
        code: -400,
        hint: (result.stderr || result.stdout).trim().slice(0, 200),
      });
    }
  }
  return names.length;
}

async function navigate(bin, url, timeoutMs) {
  const result = await agentBrowser(bin, ['open', url], { timeoutMs }, { retries: 1 });
  if (result.code !== 0) {
    throw new BiliError(`打开页面失败：${url}`, {
      code: -400,
      hint: (result.stderr || result.stdout).trim().slice(0, 300),
    });
  }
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

async function evalExpression(bin, expression, { timeoutMs = 30_000, retries = 0 } = {}) {
  const result = await agentBrowser(bin, ['eval', expression], { timeoutMs }, { retries });
  if (result.code !== 0) {
    throw new BiliError('agent-browser eval 失败', { code: -400, hint: (result.stderr || result.stdout).trim().slice(0, 300) });
  }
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

async function evalInPage(bin, script, timeoutMs) {
  const result = await agentBrowser(bin, ['eval', '--stdin'], { input: script, timeoutMs });
  if (result.code !== 0) {
    throw new BiliError('页面脚本执行失败', { code: -400, hint: (result.stderr || result.stdout).trim().slice(0, 400) });
  }
}

export async function postImageComment({ video, dynamicId, imagePath, message, confirm = false } = {}) {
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
  await ensureAgentBrowser(bin);
  const cookies = await loadLoginCookies();
  await injectCookies(bin, cookies);
  await navigate(bin, url, 45_000);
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
  await evalInPage(bin, script, DEFAULT_TIMEOUT_MS + 30_000);

  const deadline = Date.now() + DEFAULT_TIMEOUT_MS + 30_000;
  let result = null;
  while (Date.now() < deadline) {
    const current = await evalExpression(bin, 'window.__biliResult ? JSON.stringify(window.__biliResult) : ""', {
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
