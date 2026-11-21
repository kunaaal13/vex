import type { SealedMcpOAuthProvider } from "@vex/server/connectors/mcp/oauth-provider"
import type { AgentMcpOAuthProvider } from "agents"

/**
 * The agents SDK's view of a sealed MCP sign-in provider. The SDK declares its own provider class
 * as implementing this interface; this repo's exactOptionalPropertyTypes is what disagrees.
 */
export function agentMcpOAuthProvider(provider: SealedMcpOAuthProvider): AgentMcpOAuthProvider {
  // SAFETY: it is the SDK's own provider class; the one mismatch is `clientMetadataUrl`, typed
  // `string | undefined` by the SDK and optional in its interface, which this repo's
  // exactOptionalPropertyTypes reads strictly. It is never set here, and the SDK checks for it.
  return provider as AgentMcpOAuthProvider
}
