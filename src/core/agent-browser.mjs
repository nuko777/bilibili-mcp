import fs from 'node:fs';
import path from 'node:path';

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
