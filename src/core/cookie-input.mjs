const MAX_COOKIE_LENGTH = 8192;
const UNSAFE_COOKIE_VALUE = /["{};,\\\s\x00-\x1f\x7f]/;

/**
 * Normalize a cookie map and drop values that would break a Cookie header.
 * Only names and reasons are reported, never values.
 */
export function sanitizeCookieMap(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Cookie 数据必须是对象');
  }
  const cookies = {};
  const skipped = [];
  for (const [name, raw] of Object.entries(input)) {
    const value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!/^[A-Za-z0-9_]+$/.test(name) || name.length > 64) {
      skipped.push({ name, reason: 'invalid_name' });
      continue;
    }
    if (!value) {
      skipped.push({ name, reason: 'empty_value' });
      continue;
    }
    if (value.length > MAX_COOKIE_LENGTH) {
      skipped.push({ name, reason: 'value_too_long' });
      continue;
    }
    if (UNSAFE_COOKIE_VALUE.test(value)) {
      skipped.push({ name, reason: 'unsafe_value' });
      continue;
    }
    cookies[name] = value;
  }
  return { cookies, skipped };
}

/**
 * Parse the line-oriented output of `agent-browser cookies get` (one
 * `name=value` per line). Values that would poison a Cookie header — quotes,
 * braces, separators or whitespace — are dropped, as is `bmg_af_sc`-style JSON.
 * Only names and reasons are reported, never the values.
 */
export function parseAgentBrowserCookies(raw) {
  const cookies = {};
  const skipped = [];
  String(raw || '').split(/\r?\n/).forEach((line, index) => {
    const text = line.trim();
    if (!text) return;
    const separator = text.indexOf('=');
    if (separator <= 0) {
      skipped.push({ line: index + 1, reason: 'malformed' });
      return;
    }
    const name = text.slice(0, separator).trim();
    const value = text.slice(separator + 1).trim();
    if (!/^[A-Za-z0-9_]+$/.test(name) || name.length > 64) {
      skipped.push({ line: index + 1, name, reason: 'invalid_name' });
      return;
    }
    if (!value) {
      skipped.push({ line: index + 1, name, reason: 'empty_value' });
      return;
    }
    if (value.length > MAX_COOKIE_LENGTH) {
      skipped.push({ line: index + 1, name, reason: 'value_too_long' });
      return;
    }
    if (UNSAFE_COOKIE_VALUE.test(value)) {
      skipped.push({ line: index + 1, name, reason: 'unsafe_value' });
      return;
    }
    cookies[name] = value;
  });
  return { cookies, skipped };
}
