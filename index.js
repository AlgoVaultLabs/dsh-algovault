/**
 * AlgoVault bundle entry point.
 *
 * The bundle's work is done by cordis.patch.yml, which mounts
 * @deepseek-ai/dsh-mcp-client against api.algovault.com/mcp. This module exists
 * so the package declares a committed runtime entry and can report that the
 * layer was applied.
 */

export const name = 'dsh-algovault'

export function apply() {
  // Intentionally empty: the patch layer mounts the MCP client.
}
