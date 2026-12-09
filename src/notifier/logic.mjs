/**
 * Pure helpers for the optional DSH notification poller.
 *
 * The poller only needs counts: fetching the actual notification or message
 * lists would mark them read in Bilibili. Everything here is side-effect free
 * so the wake-up rules can be tested without a DSH host.
 */

export const NOTIFIER_DEFAULTS = Object.freeze({
  intervalMs: 60_000,
  repeatMs: 600_000,
  targetSessionId: '',
});

export function zeroCounts() {
  return { reply: 0, at: 0, private: 0, combined: 0 };
}

export function toCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

/**
 * Keep only the counters the notifier reports:
 * replies, @ mentions, and private messages from followed users.
 * `unfollow_unread`, business messages, likes, and system notices are ignored.
 */
export function collectCounts(status) {
  const unread = status?.unread;
  const privateUnread = status?.private_unread;
  return {
    reply: toCount(unread?.reply),
    at: toCount(unread?.at),
    private: toCount(privateUnread?.follow_unread),
    // B站有时会把同一条“既是回复又@我”的评论计入两次；recv_reply 是合并数，
    // 用它在两者都非零时减去重复。
    combined: toCount(unread?.recv_reply),
  };
}

export function totalCount(counts) {
  return counts.reply + counts.at + counts.private;
}

/** A single line with no instruction: the receiving agent decides what to do. */
export function buildPrompt(counts) {
  const parts = [];
  const replyTotal = counts.reply + counts.at;
  const combined = counts.combined > 0 && counts.combined < replyTotal ? counts.combined : replyTotal;
  if (combined > 0 && combined < replyTotal) {
    parts.push(`回复/@ 共 ${combined} 条`);
  } else {
    if (counts.reply > 0) parts.push(`回复 ${counts.reply} 条`);
    if (counts.at > 0) parts.push(`@我 ${counts.at} 条`);
  }
  if (counts.private > 0) parts.push(`私信 ${counts.private} 条`);
  return `[B站通知] ${parts.length ? parts.join('，') : '有新通知'}`;
}

/**
 * Decide whether to wake the target session.
 *
 * `lastCounts` follows the latest observation instead of a historical maximum,
 * so a read followed by a new message can still trigger. A same-poll
 * read-plus-new keeps the total unchanged and is covered by the repeat gate.
 */
export function shouldWake({ counts, lastCounts, lastWakeAt, now, repeatMs }) {
  if (totalCount(counts) === 0) {
    return { wake: false, reset: true, increased: false, due: false };
  }
  const increased =
    counts.reply > lastCounts.reply ||
    counts.at > lastCounts.at ||
    counts.private > lastCounts.private;
  const due = lastWakeAt === 0 || now - lastWakeAt >= repeatMs;
  return { wake: increased || due, reset: false, increased, due };
}

/** Newest non-blank, non-subagent session; ties fall back to list order. */
export function pickRecentSession(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  const candidates = items.filter(
    (item) =>
      item &&
      typeof item.sessionId === 'string' &&
      item.sessionId.length > 0 &&
      item.blank !== true &&
      item.origin !== 'subagent',
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return candidates[0].sessionId;
}

function intInRange(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function resolveConfig(raw = {}) {
  return {
    intervalMs: intInRange(raw?.intervalMs, NOTIFIER_DEFAULTS.intervalMs, 15_000, 3_600_000),
    repeatMs: intInRange(raw?.repeatMs, NOTIFIER_DEFAULTS.repeatMs, 0, 86_400_000),
    targetSessionId:
      typeof raw?.targetSessionId === 'string' ? raw.targetSessionId.trim() : '',
  };
}
