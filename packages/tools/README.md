# @kriyabot/tools

The tools a bot can call: where their rows come from, and (from the tool loop on) how calls run.

| Import                        | Contents                                                                                                                                  | Kind |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `@kriyabot/tools/mcp-catalog` | `McpToolListing`, `effectOf(annotations)`, `modelToolName(server, tool)`, `mcpToolDefs(listings, serverNames, allowedServerIds)`          | pure |
| `@kriyabot/tools/mcp-results` | `mcpResultText(result, limit?)` → `{ text, isError }` (text parts joined, capped at `RESULT_CHAR_LIMIT` = 12k), `ToolResultText`          | pure |
| `@kriyabot/tools/loop-guard`  | `callFingerprint(name, input)` (key-order independent), `isRunaway(earlier, fingerprint)` (blocks the 6th identical call), `REPEAT_LIMIT` | pure |

- Tool rows (`ToolDef` in `@kriyabot/protocol/tool-catalog`) are derived per turn, not stored: built-ins from code, MCP tools from the agents SDK's live server state. The only stored fact is which servers a bot may use (`bot_mcp_servers` in UserHub).
- MCP annotations set the effect: `readOnlyHint` → `read`, `destructiveHint` → `destructive`, otherwise `write`. The rule key is `mcp:<server name>`.
- Model-facing names are `<server>__<tool>`, squeezed into `[\w-]{1,64}`.
