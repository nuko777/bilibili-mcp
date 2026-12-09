import { fileURLToPath } from 'node:url'
import { registerBilibili } from '../plugin/register.mjs'

/**
 * Maintainer bundle entry: registers the MCP server from this checkout with the
 * harness MCP manager, so DSH loads the working tree instead of the npm package.
 * Edit `src/server.mjs`, then reload the connection (disable and re-enable this
 * entry in Plugin Manager, or restart `dsh web`).
 */

export const name = 'bilibili-mcp-dev'

export const inject = ['mcpManager']

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

export function apply(ctx) {
  registerBilibili(ctx, { cwd: repoRoot })
}
