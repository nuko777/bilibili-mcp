import { fileURLToPath } from 'node:url'

/**
 * Maintainer bundle entry: registers the MCP server from this checkout with the
 * harness MCP manager, so DSH loads the working tree instead of the npm package.
 * Edit `src/server.mjs`, then reload the connection (disable and re-enable this
 * entry in Plugin Manager, or restart `dsh web`).
 */

export const name = 'bilibili-mcp-dev'

export const inject = ['mcpManager']

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

const serverEntry = fileURLToPath(new URL('../../src/server.mjs', import.meta.url))

export function apply(ctx) {
  ctx.mcpManager.register('bilibili', {
    transport: 'stdio',
    command: process.execPath,
    args: [serverEntry],
    cwd: repoRoot,
    // An Electron-based harness must run its own binary as Node for this child.
    env: { ELECTRON_RUN_AS_NODE: '1' },
    toolCallTimeoutMs: 180_000,
  })
}
