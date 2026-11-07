# @kriyabot/mcp

Kriyabot as an MCP server: what Claude Code, Cursor and other MCP clients get once the user connects them. Design: `docs/architecture.md` §5 MCP server.

| Import                       | Contents                                                                                                                                                                                                                                                                                 | Kind                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `@kriyabot/mcp/mcp-tools`    | `buildMcpServer(api, scopes)` (read tools always: `list_bots`, `list_rooms`, `inbox`, `list_chats`, `read_chat`, `read_room`, `list_routines`; with `kriyabot:act`: `message_bot`, `message_room`, `answer_card`, `run_routine`), `KriyabotApi`, `READ_SCOPE`, `ACT_SCOPE`, `MCP_SCOPES` | pure (effects injected) |
| `@kriyabot/mcp/consent-page` | `consentPage(facts, handle, email)` (escaped HTML: who asks, where access goes, which scopes), `SCOPE_TEXT`, `ConsentFacts`                                                                                                                                                              | pure                    |
