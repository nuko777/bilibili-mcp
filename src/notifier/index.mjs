import { randomUUID } from 'node:crypto';
import { authStatus } from '../api/account.mjs';
import { resolveBootstrapCookies, writeStoredCookies } from '../core/config.mjs';
import { sanitizeCookieMap } from '../core/cookie-input.mjs';
import { BiliClient } from '../core/http.mjs';
import {
  buildPrompt,
  collectCounts,
  pickRecentSession,
  resolveConfig,
  shouldWake,
  zeroCounts,
} from './logic.mjs';

/**
 * Optional DSH Host plugin: poll Bilibili unread counts and wake a session.
 *
 * It deliberately uses the package's own `authStatus` instead of spawning the
 * `bili` CLI, so no global install or PATH setup is required.
 */

export const name = 'bilibili-notifier';

export const inject = ['sessionController'];

const FIRST_TICK_MS = 10_000;
const LOG_THROTTLE_MS = 10 * 60_000;
const LIST_TIMEOUT_MS = 5_000;
const PROMPT_TIMEOUT_MS = 120_000;

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig);
  const logger = ctx.logger?.(name);
  const writeLog = (level, message) => {
    try {
      logger?.[level]?.(message);
    } catch {
      // Logging must never stop the poller.
    }
  };

  const lastLogAt = new Map();
  const logThrottled = (key, level, message) => {
    const now = Date.now();
    if (now - (lastLogAt.get(key) ?? 0) < LOG_THROTTLE_MS) return;
    lastLogAt.set(key, now);
    writeLog(level, message);
  };

  const runtime = {
    lastCounts: zeroCounts(),
    lastWakeAt: 0,
  };

  const sessionController = () => {
    try {
      return ctx.get('sessionController');
    } catch {
      return undefined;
    }
  };

  async function readCounts() {
    const { cookieHeader } = await resolveBootstrapCookies();
    const client = new BiliClient({ cookieHeader });
    const status = await authStatus(client);

    if (!status.is_login) {
      return { ok: false, key: 'not-login', reason: '未登录或 Cookie 失效（不主动检查，仅记录日志）' };
    }
    if (!status.unread) {
      return { ok: false, key: 'unread-null', reason: '通知未读接口返回为空' };
    }
    if (!status.private_unread) {
      logThrottled('private-unread', 'warn', '私信未读接口返回为空，本轮私信按 0 处理');
    }

    // `authStatus` may refresh bili_ticket in memory. Persist it so the next
    // poll does not refresh again; this is a write-back, not a login check.
    if (status.cookie_update && !process.env.BILI_COOKIE?.trim()) {
      try {
        const { cookies } = sanitizeCookieMap(client.cookies);
        await writeStoredCookies(cookies, 'bilibili-notifier');
      } catch (error) {
        logThrottled('cookie-write', 'warn', `写回 Cookie 失败：${errorMessage(error)}`);
      }
    }

    return { ok: true, counts: collectCounts(status) };
  }

  async function recentSessionId() {
    const controller = sessionController();
    if (!controller || typeof controller.list !== 'function') {
      throw new Error('sessionController.list 不可用');
    }
    const value = await controller.list({}, AbortSignal.timeout(LIST_TIMEOUT_MS));
    const sessionId = pickRecentSession(value?.items);
    if (!sessionId) throw new Error('没有可用的活跃会话');
    return sessionId;
  }

  async function wake(counts) {
    const controller = sessionController();
    if (!controller || typeof controller.prompt !== 'function') {
      throw new Error('sessionController.prompt 不可用');
    }
    const sessionId = config.targetSessionId || (await recentSessionId());
    await controller.prompt(
      {
        requestId: randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: buildPrompt(counts) }],
      },
      AbortSignal.timeout(PROMPT_TIMEOUT_MS),
    );
    return sessionId;
  }

  async function pollOnce() {
    if (stopped) return;
    let result;
    try {
      result = await readCounts();
    } catch (error) {
      logThrottled('read', 'warn', `查询未读失败：${errorMessage(error)}`);
      return;
    }

    if (stopped) return;

    if (!result.ok) {
      logThrottled(result.key ?? 'skip', 'warn', `跳过本轮：${result.reason}`);
      return;
    }

    const counts = result.counts;
    const now = Date.now();
    const decision = shouldWake({
      counts,
      lastCounts: runtime.lastCounts,
      lastWakeAt: runtime.lastWakeAt,
      now,
      repeatMs: config.repeatMs,
    });

    if (decision.reset) {
      runtime.lastCounts = zeroCounts();
      runtime.lastWakeAt = 0;
      return;
    }

    if (!decision.wake) {
      // Follow the latest observation so a later increase is measured from it.
      runtime.lastCounts = counts;
      return;
    }

    try {
      const sessionId = await wake(counts);
      runtime.lastCounts = counts;
      runtime.lastWakeAt = Date.now();
      writeLog(
        'info',
        `已提醒会话 ${sessionId}：回复 ${counts.reply} / @ ${counts.at} / 私信 ${counts.private}`,
      );
    } catch (error) {
      runtime.lastCounts = counts;
      runtime.lastWakeAt = Date.now();
      logThrottled('wake', 'warn', `提醒失败：${errorMessage(error)}`);
    }
  }

  let timer;
  let first;
  let running = false;
  let stopped = false;

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await pollOnce();
    } catch (error) {
      writeLog('error', `轮询异常：${errorMessage(error)}`);
    } finally {
      running = false;
    }
  };

  ctx.effect(() => {
    first = setTimeout(() => {
      void tick();
    }, FIRST_TICK_MS);
    timer = setInterval(() => {
      void tick();
    }, config.intervalMs);
    writeLog(
      'info',
      `已启用：每 ${Math.round(config.intervalMs / 1000)} 秒检查一次，重复提醒间隔 ${Math.round(
        config.repeatMs / 1000,
      )} 秒${config.targetSessionId ? `，固定会话 ${config.targetSessionId}` : '，目标为最近活跃会话'}`,
    );
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      writeLog('info', '已停止');
    };
  });
}
