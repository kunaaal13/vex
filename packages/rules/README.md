# @kriyabot/rules

Whether a tool call runs, asks first, or is blocked. Pure.

| Import                   | Contents                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kriyabot/rules/decide` | `decide(rules, tool, { background })` → `allow` / `ask` / `block`, `RuleMode`, `DEFAULT_MODES`, `DecideContext`, `BLOCKED_OUTPUT` (a blocked call's tool output) |

- A saved rule for the tool's action class (`mcp:<server>`, …) wins. Without one, the tool's own `defaultMode` applies (memory writes run), then `DEFAULT_MODES`: `read` runs, `write` and `destructive` ask.
- In the background (routines, email, webhooks) nobody can answer a card, so `ask` becomes `block` unless the tool only reads.
- Rules live in the BotAgent's `rules` table. "Always" on a card saves `allow` for that action class.
