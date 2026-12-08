import { fileURLToPath } from 'node:url'

/**
 * DSH bundle entry: contributes the Bilibili MCP server shipped in this package
 * to the harness MCP manager. The manager owns the connection's lifecycle,
 * status, restart, and probe, and the server runs from this package's own
 * `src/server.mjs` — no global install and no npx download.
 */

export const name = 'bilibili-mcp'

export const inject = ['mcpManager']

/** Absolute path of the stdio server shipped beside this plugin. */
const serverEntry = fileURLToPath(new URL('../../src/server.mjs', import.meta.url))

export function apply(ctx) {
  ctx.mcpManager.register('bilibili', {
    transport: 'stdio',
    command: process.execPath,
    args: [serverEntry],
    // An Electron-based harness must run its own binary as Node for this child.
    env: { ELECTRON_RUN_AS_NODE: '1' },
    toolCallTimeoutMs: 180_000,
  })
}
