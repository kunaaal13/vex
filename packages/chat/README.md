# @kriyabot/chat

Pure chat logic shared by the BotAgent and the browser: how log events become chat bubbles, and what an engine sees for a turn. No I/O.

| Import                    | Contents                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `@kriyabot/chat/messages` | `ChatMessage`, `MessageChange`, `messageChangeFor(record, open)`, `applyMessageChange`, `openMessageIn`, `reduce(messages, record)` |
| `@kriyabot/chat/context`  | `buildContext(bot, history, now, limit?)` → `TurnInput` or `null`, `BotPersona`, `CONTEXT_MESSAGES`                                 |

## Projection rule

`messageChangeFor` is the only place that decides what an event does to the messages:

| Event         | Change                                                                                 |
| ------------- | -------------------------------------------------------------------------------------- |
| `user_msg`    | open a `user` message, `done`                                                          |
| `text`        | append to the turn's streaming assistant message, or open one                          |
| `done`        | close the streaming message as `done`                                                  |
| `error`       | close the streaming message as `error`, or open an `error` message with the error text |
| anything else | none (tools and cards arrive in phase 2)                                               |

- The BotAgent applies each `MessageChange` to its `messages` table. The browser folds the same events with `reduce`, so both sides always agree.
- A message's identity is its `firstSeq`.
- `buildContext` keeps only `done` messages (the last `CONTEXT_MESSAGES`), and returns `null` unless the thread ends on a user message.
