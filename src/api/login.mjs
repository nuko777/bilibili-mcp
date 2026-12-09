import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { BiliError } from '../core/errors.mjs';
import { findFfmpeg } from '../media/ffmpeg.mjs';
import { parseAgentBrowserCookies } from '../core/cookie-input.mjs';
import { missingLoginCookies } from '../core/cookies.mjs';
import { writeStoredCookies } from '../core/config.mjs';
import { runAgentBrowser } from '../core/agent-browser.mjs';

const LOGIN_URL = 'https://passport.bilibili.com/login';
const NAV_URL = 'https://api.bilibili.com/x/web-interface/nav';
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
  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    throw new BiliError('无法读取登录状态', {
      code: -400,
      hint: '页面可能还没加载完，稍后重试；如果浏览器已关闭，重新获取二维码。',
    });
  }
  let nav = parsed;
  if (typeof nav === 'string') {
    try {
      nav = JSON.parse(nav);
    } catch {
      throw new BiliError('无法读取登录状态', {
        code: -400,
        hint: '页面可能还没加载完，稍后重试；如果浏览器已关闭，重新获取二维码。',
      });
    }
  }
  if (!nav || typeof nav !== 'object') {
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
