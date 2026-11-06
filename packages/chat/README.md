# @kriyabot/chat

Chat logic shared by the BotAgent and the browser: how log events become chat bubbles, what an engine sees for a turn, and the BotAgent's event-log storage. `messages`, `context` and `rows` are pure and browser-safe; `event-store` touches DO SQLite.

| Import                       | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Kind      |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/chat/messages`    | `ChatMessage`, `MessageChange`, `messageChangeFor(record, open)`, `applyMessageChange`, `openMessageIn`, `reduce(messages, record)`                                                                                                                                                                                                                                                                                                                      | pure      |
| `@kriyabot/chat/context`     | `buildContext(bot, history, now, { limit?, memory?, tools? })` → `TurnInput` or `null`, `toolNotes(records)` (finished tool calls as one-line notes folded into the reply around them), `ToolNote`, `ContextOptions`, `transcriptForCli(history, limit?)` (earlier messages as text for a CLI whose session was lost), `BotPersona`, `CONTEXT_MESSAGES`                                                                                                  | pure      |
| `@kriyabot/chat/cards`       | `ApprovalCard`, `CardChange`, `cardChangeFor(record)` (the card projection rule), `reduceCards`                                                                                                                                                                                                                                                                                                                                                          | pure      |
| `@kriyabot/chat/tool-calls`  | `ToolCallView`, `reduceToolCalls`: tool chips for the browser                                                                                                                                                                                                                                                                                                                                                                                            | pure      |
| `@kriyabot/chat/rows`        | `toEventRecord(row)`, `toChatMessage(row)`: BotAgent rows → protocol and chat shapes                                                                                                                                                                                                                                                                                                                                                                     | pure      |
| `@kriyabot/chat/event-store` | `appendEvent` (insert + `messages` and `cards` projections in one transaction), `eventsAfter`, `threadMessages`, `threadToolEvents`, `listThreads`, `createThread`, `renameThread`, `archiveThread`, `titleFromFirstMessage`, `backfillThreadTitles`, `firstExchangeToName`, `setModelTitle`, `startTurn`, `endTurn`, `openTurnOf`, `turnOfClientId`, `threadExists`, `interruptOpenTurns`, `rulesOf`, `saveRule`, `deleteRule`, `cardById`, `openCards` | effectful |

## Projection rule

`messageChangeFor` is the only place that decides what an event does to the messages:

| Event         | Change                                                                                 |
| ------------- | -------------------------------------------------------------------------------------- |
| `user_msg`    | open a `user` message, `done`                                                          |
| `text`        | append to the turn's streaming assistant message, or open one                          |
| `tool_start`  | close the streaming message as `done`, so text after the tool starts a new bubble      |
| `done`        | close the streaming message as `done`                                                  |
| `error`       | close the streaming message as `error`, or open an `error` message with the error text |
| anything else | none (tools and cards arrive in phase 2)                                               |

- The BotAgent applies each `MessageChange` to its `messages` table. The browser folds the same events with `reduce`, so both sides always agree.
- A message's identity is its `firstSeq`.
- `buildContext` keeps only `done` messages plus earlier tool calls as `[tool name(input) → ok: output]` notes (input 300, output 600 characters), merges each run of one role into one message, keeps the last `CONTEXT_MESSAGES`, and returns `null` unless the thread ends on a user message.
