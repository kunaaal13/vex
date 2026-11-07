# @kriyabot/rooms

Pure rules for rooms (one chat shared by the user and several bots): who answers a message, what each bot is shown, and when a round stops. The RoomAgent Durable Object in `apps/web` runs them. Design: `docs/architecture.md` §9 Rooms.

| Import                       | Contents                                                                                                                                                                                                                                                                                     | Kind |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `@kriyabot/rooms/room-turns` | `firstSpeakers(text, members)`, `mentionedIn(text, members)` (whole `@Name` only: not glued to a word or an email), `unseenBy(log, botId)`, `unseenAttachments(unseen)` (files a bot has not seen, at most 10), `roomTurnText(...)` (names attached files), `MAX_BOT_TURNS`, `LIVE_MESSAGES` | pure |
