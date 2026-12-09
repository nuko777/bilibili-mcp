import { fileURLToPath } from 'node:url'

/** Absolute path of the stdio server shipped beside this plugin. */
const serverEntry = fileURLToPath(new URL('../../src/server.mjs', import.meta.url))

/**
 * Register the Bilibili MCP server with the harness MCP manager. The official
 * bundle and the maintainer dev bundle share this implementation; the dev
 * bundle only adds `cwd` so relative paths resolve inside the checkout.
 */
export function registerBilibili(ctx, { cwd } = {}) {
  const options = {
    transport: 'stdio',
    command: process.execPath,
    args: [serverEntry],
    // An Electron-based harness must run its own binary as Node for this child.
    env: { ELECTRON_RUN_AS_NODE: '1' },
    toolCallTimeoutMs: 180_000,
  }
  if (cwd) options.cwd = cwd
  ctx.mcpManager.register('bilibili', options)
}
