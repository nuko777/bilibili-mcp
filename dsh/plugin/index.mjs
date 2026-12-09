import { registerBilibili } from './register.mjs'

/**
 * DSH bundle entry: contributes the Bilibili MCP server shipped in this package
 * to the harness MCP manager. The manager owns the connection's lifecycle,
 * status, restart, and probe, and the server runs from this package's own
 * `src/server.mjs` — no global install and no npx download.
 */

export const name = 'bilibili-mcp'

export const inject = ['mcpManager']

export function apply(ctx) {
  registerBilibili(ctx)
}
