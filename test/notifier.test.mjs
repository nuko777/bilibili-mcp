import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPrompt,
  collectCounts,
  pickRecentSession,
  resolveConfig,
  shouldWake,
  totalCount,
  zeroCounts,
} from '../src/notifier/logic.mjs';

const ZERO = zeroCounts();

test('collectCounts uses only follow_unread for private messages', () => {
  const counts = collectCounts({
    unread: { reply: 2, at: 1, like: 9, sys_msg: 4, recv_reply: 8 },
    private_unread: {
      follow_unread: 3,
      unfollow_unread: 7,
      biz_msg_follow_unread: 5,
      biz_msg_unfollow_unread: 6,
      custom_unread: 4,
    },
  });
  assert.deepEqual(counts, { reply: 2, at: 1, private: 3, combined: 8 });
});

test('collectCounts tolerates missing sections and invalid values', () => {
  assert.deepEqual(collectCounts({}), { reply: 0, at: 0, private: 0, combined: 0 });
  assert.deepEqual(
    collectCounts({ unread: { reply: -1, at: 'x' }, private_unread: null }),
    { reply: 0, at: 0, private: 0, combined: 0 },
  );
});

test('buildPrompt lists only non-zero categories', () => {
  assert.equal(
    buildPrompt({ reply: 2, at: 1, private: 3 }),
    '[B站通知] 回复 2 条，@我 1 条，私信 3 条',
  );
  assert.equal(buildPrompt({ reply: 0, at: 0, private: 1 }), '[B站通知] 私信 1 条');
  assert.equal(buildPrompt(ZERO), '[B站通知] 有新通知');
  assert.equal(totalCount({ reply: 1, at: 2, private: 3 }), 6);
});

test('buildPrompt subtracts the overlap of a reply that also mentions me', () => {
  assert.equal(
    buildPrompt({ reply: 1, at: 1, private: 0, combined: 1 }),
    '[B站通知] 回复/@ 共 1 条',
  );
  assert.equal(
    buildPrompt({ reply: 2, at: 1, private: 0, combined: 2 }),
    '[B站通知] 回复/@ 共 2 条',
  );
  assert.equal(
    buildPrompt({ reply: 1, at: 1, private: 0, combined: 2 }),
    '[B站通知] 回复 1 条，@我 1 条',
  );
});

test('shouldWake resets when unread clears', () => {
  assert.deepEqual(
    shouldWake({
      counts: ZERO,
      lastCounts: { reply: 2, at: 0, private: 0 },
      lastWakeAt: 100,
      now: 200,
      repeatMs: 600_000,
    }),
    { wake: false, reset: true, increased: false, due: false },
  );
});

test('shouldWake wakes on the first unread', () => {
  assert.deepEqual(
    shouldWake({
      counts: { reply: 1, at: 0, private: 0 },
      lastCounts: ZERO,
      lastWakeAt: 0,
      now: 1_000,
      repeatMs: 600_000,
    }),
    { wake: true, reset: false, increased: true, due: true },
  );
});

test('shouldWake wakes on an increase inside the repeat window', () => {
  const now = 1_000_000;
  assert.deepEqual(
    shouldWake({
      counts: { reply: 2, at: 0, private: 0 },
      lastCounts: { reply: 1, at: 0, private: 0 },
      lastWakeAt: now - 1_000,
      now,
      repeatMs: 600_000,
    }),
    { wake: true, reset: false, increased: true, due: false },
  );
});

test('shouldWake suppresses equal counts until the repeat interval', () => {
  const now = 1_000_000;
  assert.deepEqual(
    shouldWake({
      counts: { reply: 2, at: 0, private: 0 },
      lastCounts: { reply: 2, at: 0, private: 0 },
      lastWakeAt: now - 1_000,
      now,
      repeatMs: 600_000,
    }),
    { wake: false, reset: false, increased: false, due: false },
  );
  assert.deepEqual(
    shouldWake({
      counts: { reply: 2, at: 0, private: 0 },
      lastCounts: { reply: 2, at: 0, private: 0 },
      lastWakeAt: now - 600_000,
      now,
      repeatMs: 600_000,
    }),
    { wake: true, reset: false, increased: false, due: true },
  );
});

test('shouldWake catches a decrease followed by a new message', () => {
  const now = 1_000_000;
  const afterDecrease = { reply: 1, at: 0, private: 0 };
  const afterNewMessage = { reply: 2, at: 0, private: 0 };
  assert.equal(
    shouldWake({
      counts: afterDecrease,
      lastCounts: { reply: 2, at: 0, private: 0 },
      lastWakeAt: now - 1_000,
      now,
      repeatMs: 600_000,
    }).wake,
    false,
  );
  assert.equal(
    shouldWake({
      counts: afterNewMessage,
      lastCounts: afterDecrease,
      lastWakeAt: now - 1_000,
      now,
      repeatMs: 600_000,
    }).wake,
    true,
  );
});

test('pickRecentSession ignores blank and subagent sessions', () => {
  assert.equal(
    pickRecentSession([
      { sessionId: 'blank', updatedAt: 400, blank: true },
      { sessionId: 'sub', updatedAt: 300, origin: 'subagent' },
      { sessionId: 'old', updatedAt: 100 },
      { sessionId: 'new', updatedAt: 200 },
    ]),
    'new',
  );
  assert.equal(pickRecentSession([]), null);
  assert.equal(pickRecentSession([{ sessionId: '', updatedAt: 1 }]), null);
  assert.equal(pickRecentSession(null), null);
});

test('resolveConfig applies defaults, clamps, and trims', () => {
  assert.deepEqual(resolveConfig(), {
    intervalMs: 60_000,
    repeatMs: 600_000,
    targetSessionId: '',
  });
  assert.equal(resolveConfig({ intervalMs: 1 }).intervalMs, 15_000);
  assert.equal(resolveConfig({ intervalMs: 9_999_999 }).intervalMs, 3_600_000);
  assert.equal(resolveConfig({ repeatMs: 0 }).repeatMs, 0);
  assert.equal(resolveConfig({ repeatMs: -1 }).repeatMs, 0);
  assert.equal(resolveConfig({ repeatMs: 'abc' }).repeatMs, 600_000);
  assert.equal(resolveConfig({ targetSessionId: '  dsh-im-session-1  ' }).targetSessionId, 'dsh-im-session-1');
  assert.equal(resolveConfig({ targetSessionId: null }).targetSessionId, '');
});
