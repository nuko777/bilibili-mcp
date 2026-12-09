import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BiliError } from '../core/errors.mjs';
import { resolveAgentBrowserBinary } from './login.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/post-image-comment.mjs', import.meta.url));

/**
 * Publish an image comment through the external agent-browser script.
 * Pure API image comments are hidden by Bilibili, so this is the reliable path.
 */
export async function postImageComment({ video, dynamicId, imagePath, message, confirm = false } = {}) {
  const text = String(message ?? '').trim();
  if (!text) throw new BiliError('评论内容不能为空', { code: -400 });
  if (text.length > 1000) throw new BiliError('评论内容过长（最多 1000 字）', { code: -400 });
  const image = String(imagePath ?? '').trim();
  if (!image) throw new BiliError('需要提供 image_path', { code: -400 });
  if (Boolean(video) === Boolean(dynamicId)) {
    throw new BiliError('video 与 dynamic_id 二选一', { code: -400 });
  }

  let targetUrl;
  if (dynamicId) {
    const id = String(dynamicId).trim();
    if (!/^\d+$/.test(id)) throw new BiliError('dynamic_id 必须是数字 ID', { code: -400 });
    targetUrl = `https://www.bilibili.com/opus/${id}`;
  } else {
    targetUrl = String(video).trim();
  }
  const stat = await fs.stat(image).catch(() => null);
  if (!stat?.isFile()) throw new BiliError(`图片不存在或不是文件：${image}`, { code: -400 });
  if (!confirm) {
    return {
      ok: true,
      dry_run: true,
      action: 'image_comment',
      target: targetUrl,
      image_path: image,
      message: text,
      hint: '图片评论通过 agent-browser 浏览器发布；确认后设 confirm=true。',
    };
  }

  const env = { ...process.env };
  const bin = resolveAgentBrowserBinary();
  if (bin) env.AGENT_BROWSER_BIN = bin;

  const { parsed, exitCode, stderr } = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [SCRIPT_PATH, '--url', targetUrl, '--image', image, '--text', text],
      { env, timeout: 300_000, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderrText) => {
        const output = String(stdout || '').trim();
        const start = output.indexOf('{');
        const end = output.lastIndexOf('}');
        if (start !== -1 && end > start) {
          try {
            resolve({
              parsed: JSON.parse(output.slice(start, end + 1)),
              exitCode: error?.code ?? 0,
              stderr: String(stderrText || ''),
            });
            return;
          } catch {
            // fall through to error
          }
        }
        const detail = String(stderrText || output || error?.message || '').trim().slice(0, 400);
        reject(new BiliError('图片评论发布失败', {
          code: -400,
          hint: detail || '检查 agent-browser、登录态和图片路径后重试。',
        }));
      },
    );
  });

  if (parsed.ok === false) {
    return {
      ...parsed,
      exit_code: exitCode,
      hint: parsed.note || `图片评论可能已发出但未确认图片（${stderr.trim() || 'exit ' + exitCode}），先查评论列表，不要直接重试。`,
    };
  }
  return { ...parsed, exit_code: exitCode };
}
