import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BiliError } from './errors.mjs';

const INSTALL_HINT = 'agent-browser 是外部依赖：先 npm i -g agent-browser，或把 AGENT_BROWSER_BIN 指向可执行文件。';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolve the external agent-browser CLI. On Windows npm installs a .cmd shim
 * that Node cannot spawn directly, so prefer the packaged native executable.
 */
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
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return 'agent-browser';
}

function runOnce(bin, args, { input = null, timeoutMs = 120_000 } = {}) {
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
      reject(new BiliError('无法运行 agent-browser', { code: -400, hint: `${error.message}；${INSTALL_HINT}` }));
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

/**
 * Run agent-browser with optional stdin, timeout and retries. Throws a
 * BiliError on spawn/timeout/non-zero exit so callers only handle success.
 */
export async function runAgentBrowser(args, {
  input = null,
  timeoutMs = 120_000,
  retries = 0,
  bin = resolveAgentBrowserBinary(),
} = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const result = await runOnce(bin, args, { input, timeoutMs });
    const combined = `${result.stdout}\n${result.stderr}`;
    const retryable = result.code !== 0 && /Resource temporarily unavailable|temporarily unavailable|timed out|timeout/i.test(combined);
    if (result.code !== 0 && retryable && attempt < retries) {
      await sleep(1200 * (attempt + 1));
      continue;
    }
    if (result.code !== 0) {
      const detail = combined.trim().slice(0, 400) || `exit ${result.code}`;
      throw new BiliError('agent-browser 执行失败', { code: -400, hint: detail });
    }
    return result;
  }
  throw new BiliError('agent-browser 执行失败', { code: -400, hint: INSTALL_HINT });
}
