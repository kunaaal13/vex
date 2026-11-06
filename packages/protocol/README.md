# @kriyabot/protocol

Zod schemas and types for everything that crosses a boundary: engine output, the bot event log, and the browser ↔ BotAgent socket. Each schema and its type share one name (`EngineEvent` is both).

| Import                            | Contents                                                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kriyabot/protocol/ids`          | `ThreadId`, `TurnId`, `Seq`, `ClientId`                                                                                                                                                                 |
| `@kriyabot/protocol/engine-event` | `EngineEvent` union: `text`, `reasoning`, `tool_start`, `tool_end`, `approval`, `question`, `usage`, `done`, `error`                                                                                    |
| `@kriyabot/protocol/event-log`    | `LogEvent` (`user_msg` + every engine event), `EventRecord` (seq, thread, turn, time, event), `MAX_MESSAGE_LENGTH`                                                                                      |
| `@kriyabot/protocol/bot-socket`   | `SendInput`, `SubscribeInput`, `ServerMessage` (`events`, `error`), `SocketErrorCode`                                                                                                                   |
| `@kriyabot/protocol/turn-input`   | `TurnInput` (system prompt + messages ending on the user), `TurnMessage`                                                                                                                                |
| `@kriyabot/protocol/hub-socket`   | `Bot`, `BotId`, `CreateBotInput`, `UpdateBotInput`, `DeleteBotInput`, `ApiKeyProvider`, `SetApiKeyInput`, `RemoveApiKeyInput`, `ApiKeySummary`, `ModelInfo`, `ListModelsInput`: browser ↔ UserHub calls |
| `@kriyabot/protocol/bot-avatars`  | `BOT_AVATAR_LOOKS` (12 shape + colour looks), `BotAvatarKind`, `BOT_AVATAR_KINDS`, `pickAvatar(taken)` (first unused look)                                                                              |

- An engine event's `type` is also its event-log type, so appending to the log adds an envelope and nothing else.
- Schemas only: no I/O and no runtime dependencies beyond `zod`. Runner messages land here in phase 3.
- Design context: `docs/architecture.md` §2, §4, §9.
