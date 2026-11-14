# @kriyabot/rules

Whether a tool call runs, asks first, or is blocked. Pure.

| Import                   | Contents                                                                                                                                                                                                                                                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kriyabot/rules/decide` | `decide(rules, tool, { background, approvalMode? })` → `allow` / `ask` / `block`, `allowedByMode(mode, tool)` (the chat's approval mode turning an ask into allow), `turnApprovalKey(tool)` (what a card's "Allow for this turn" covers), `RuleMode`, `DEFAULT_MODES`, `DecideContext`, `BLOCKED_OUTPUT` (a blocked call's tool output) |

- A saved rule for the tool's action class (`mcp:<server>`, …) wins. Without one, the tool's own `defaultMode` applies (memory writes run), then `DEFAULT_MODES`: `read` runs, `write` and `destructive` ask.
- In the background (routines, email, webhooks) nobody can answer a card, so `ask` becomes `block` unless the tool only reads.
- Rules live in the BotAgent's `rules` table. "Always" on a card saves `allow` for that action class.
- "Allow for this turn" saves nothing: later asks with the same `turnApprovalKey` run without a card until the turn ends. Kriya's and MCP tools match by tool name; a CLI's own asks by their kind (any edit, any read), except commands and deletes, which match only the exact same command or file.
- A chat's approval mode (`ask` / `edits` / `full`) applies last, only to calls that would ask, and never in the background: `edits` allows a CLI's edit, delete or move of a file inside the bot's folder (a relative `cli:` scope); `full` allows every ask. Saved blocks stay.
