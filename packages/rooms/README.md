# @vex/rooms

Pure rules for rooms (one chat shared by the user and several bots): who answers a message, what each bot is shown, and when a round stops. The RoomAgent Durable Object in `apps/api` runs them. Design: `docs/architecture.md` §9 Rooms.

| Import                  | Contents                                                                                                                                                                                                                                                                                    | Kind |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `@vex/rooms/room-turns` | `firstSpeakers(text, members)`, `mentionedIn(text, members)` (whole `@Name` only, preferring longer overlapping names), `unseenBy(log, botId)`, `unseenAttachments(unseen)`, `roomTurn(...)` (bounded text and matching attachments), `roomTurnText(...)`, `MAX_BOT_TURNS`, `LIVE_MESSAGES` | pure |
