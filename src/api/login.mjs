import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { BiliError } from '../core/errors.mjs';
import { findFfmpeg } from '../media/ffmpeg.mjs';
import { parseAgentBrowserCookies } from '../core/cookie-input.mjs';
import { missingLoginCookies } from '../core/cookies.mjs';
import { writeStoredCookies } from '../core/config.mjs';

const LOGIN_URL = 'https://passport.bilibili.com/login';
const NAV_URL = 'https://api.bilibili.com/x/web-interface/nav';
const AGENT_BROWSER_HINT =
  'agent-browser 是外部依赖：先 npm i -g agent-browser，或把 AGENT_BROWSER_BIN 指向可执行文件。本工具只调用它，不内置浏览器。';

export function resolveAgentBrowserBinary() {
  const configured = process.env.AGENT_BROWSER_BIN;
  if (configured && configured.trim()) return configured.trim();
  if (process.platform === 'win32') {
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const exe = `agent-browser-win32-${arch}.exe`;
    const candidates = [];
    for (const dir of String(process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
      candidates.push(path.join(dir, exe));
      candidates.push(path.join(dir, 'node_modules', 'agent-browser', 'bin', exe));
    }
    if (process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', 'agent-browser', 'bin', exe));
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'npm', 'node_modules', 'agent-browser', 'bin', exe));
    }
    for (const candidate of candidates) {
      if (fsSync.existsSync(candidate)) return candidate;
    }
  }
  return 'agent-browser';
}

function runAgentBrowser(args, { timeoutMs = 120_000 } = {}) {
  const bin = resolveAgentBrowserBinary();
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const detail = String(stderr || stdout || error.message || '').trim().slice(0, 300);
          if (error.code === 'ENOENT') {
            reject(new BiliError('未找到 agent-browser', { code: -400, hint: AGENT_BROWSER_HINT }));
            return;
          }
          if (error.killed) {
            reject(new BiliError('agent-browser 执行超时', { code: -400, hint: '页面可能加载太慢，稍后重试。' }));
            return;
          }
          reject(new BiliError(`agent-browser 执行失败：${detail || '未知错误'}`, {
            code: -400,
            hint: AGENT_BROWSER_HINT,
          }));
          return;
        }
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      },
    );
  });
}

async function enlargeQr(input, output) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return null;
  await new Promise((resolve, reject) => {
    execFile(
      ffmpeg,
      ['-y', '-i', input, '-vf', 'scale=560:560:flags=neighbor', output],
      { timeout: 30_000, windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    );
  });
  return output;
}

/**
 * Open the passport QR page through the external agent-browser CLI and return
 * the QR image. No polling: the caller shows the image, waits for the user,
 * then calls checkQrLogin().
 */
export async function startQrLogin() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bili-qr-'));
  try {
    await runAgentBrowser(['open', LOGIN_URL], { timeoutMs: 90_000 });
    const qrPath = path.join(dir, 'qr.png');
    await runAgentBrowser(['screenshot', 'img[src^="data:image/png"]', qrPath], { timeoutMs: 60_000 });
    let displayPath = qrPath;
    try {
      displayPath = (await enlargeQr(qrPath, path.join(dir, 'qr-560.png'))) || qrPath;
    } catch {
      displayPath = qrPath;
    }
    const data = await fs.readFile(displayPath);
    return {
      __images: [{ data: data.toString('base64'), mimeType: 'image/png' }],
      ok: true,
      bytes: data.length,
      expires_in_seconds: 180,
      hint: '二维码已返回；扫码并在手机确认后回复我，再调用 login_qr_check。不要轮询；二维码约 3 分钟过期，过期后重新获取。',
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Check the QR login result once. On success, persist the cookies and close the
 * browser; on failure, keep the browser open for another check.
 */
export async function checkQrLogin() {
  await runAgentBrowser(['open', NAV_URL], { timeoutMs: 90_000 });
  const { stdout } = await runAgentBrowser(['eval', 'document.body.innerText'], { timeoutMs: 30_000 });
  let pageText = stdout.trim();
  try {
    pageText = JSON.parse(pageText);
  } catch {
    // keep raw text
  }
  let nav;
  try {
    nav = JSON.parse(String(pageText));
  } catch {
    throw new BiliError('无法读取登录状态', {
      code: -400,
      hint: '页面可能还没加载完，稍后重试；如果浏览器已关闭，重新获取二维码。',
    });
  }
  const isLogin = nav?.code === 0 && Boolean(nav?.data?.isLogin);
  if (!isLogin) {
    return {
      is_login: false,
      hint: '还没检测到登录。请在手机上完成扫码确认后再试；二维码过期就重新调用 login_qr。',
    };
  }

  const { stdout: cookieOutput } = await runAgentBrowser(['cookies', 'get'], { timeoutMs: 30_000 });
  const { cookies } = parseAgentBrowserCookies(cookieOutput);
  if (!cookies.SESSDATA || !cookies.DedeUserID) {
    throw new BiliError('登录成功但缺少关键 Cookie', {
      code: -400,
      hint: '再调用一次 login_qr_check；仍失败就重新获取二维码。',
    });
  }
  const saved = await writeStoredCookies(cookies, 'login-qr');
  await runAgentBrowser(['close'], { timeoutMs: 30_000 }).catch(() => {});
  return {
    ok: true,
    is_login: true,
    uname: nav.data?.uname || '',
    mid: nav.data?.mid ? String(nav.data.mid) : '',
    saved: true,
    cookie_count: Object.keys(cookies).length,
    missing_recommended: missingLoginCookies(cookies),
    savedAt: saved.savedAt,
  };
}
