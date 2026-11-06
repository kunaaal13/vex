# @kriyabot/tools

The tools a bot can call: where their rows come from, and (from the tool loop on) how calls run.

| Import                            | Contents                                                                                                                                                                                              | Kind                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `@kriyabot/tools/mcp-catalog`     | `McpToolListing`, `effectOf(annotations)`, `modelToolName(server, tool)`, `mcpToolDefs(listings, serverNames, allowedServerIds)`                                                                      | pure                    |
| `@kriyabot/tools/mcp-results`     | `mcpResultText(result, limit?)` → `{ text, isError }` (text parts joined, capped at `RESULT_CHAR_LIMIT` = 12k), `ToolResultText`                                                                      | pure                    |
| `@kriyabot/tools/loop-guard`      | `callFingerprint(name, input)` (key-order independent), `isRunaway(earlier, fingerprint)` (blocks the 6th identical call), `REPEAT_LIMIT`                                                             | pure                    |
| `@kriyabot/tools/builtin-catalog` | `BUILTIN_TOOLS` (`memory_read`, `memory_write`, `web_fetch`), `MEMORY_FILE`                                                                                                                           | data                    |
| `@kriyabot/tools/builtin-tools`   | `runBuiltin(storage, name, input, now)` → `{ ok, output }`                                                                                                                                            | effectful               |
| `@kriyabot/tools/memory-store`    | `readMemory`, `listMemory`, `writeMemory` (bumps `rev`), `isMemoryPath`, `MEMORY_FILE_LIMIT` (20k)                                                                                                    | effectful               |
| `@kriyabot/tools/web-fetch`       | `webFetch(url)` (http/https GET, text only, 20 s, capped), `htmlToText(html)` (pure)                                                                                                                  | effectful               |
| `@kriyabot/tools/mcp-gateway`     | `handleGatewayMessage(message, { tools, callTool })`: MCP JSON-RPC for `/gw/mcp` (`initialize`, `ping`, `tools/list`, `tools/call`; notifications → null)                                             | pure (effects injected) |
| `@kriyabot/tools/mcp-directory`   | `FEATURED_MCP_SERVERS` (official vendor servers, OAuth-checked 2026-11-06), `registryEntries(response)` (public MCP Registry `/v0/servers` → usable remote entries), `serverSlug`, `MCP_REGISTRY_URL` | data + pure             |

- Tool rows (`ToolDef` in `@kriyabot/protocol/tool-catalog`) are derived per turn, not stored: built-ins from code, MCP tools from the agents SDK's live server state. The only stored fact is which servers a bot may use (`bot_mcp_servers` in UserHub).
- MCP annotations set the effect: `readOnlyHint` → `read`, `destructiveHint` → `destructive`, otherwise `write`. The rule key is `mcp:<server name>`.
- Model-facing names are `<server>__<tool>`, squeezed into `[\w-]{1,64}`.
- Built-ins run inside the BotAgent. `memory_write` defaults to `allow` (`defaultMode` on its row); `web_fetch` and `memory_read` are reads. `MEMORY.md` goes into every prompt via `buildContext`.
