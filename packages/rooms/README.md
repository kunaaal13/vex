# @kriyabot/rooms

Pure rules for rooms (one chat shared by the user and several bots): who answers a message, what each bot is shown, and when a round stops. The RoomAgent Durable Object in `apps/web` runs them. Design: `docs/architecture.md` §9 Rooms.

| Import                       | Contents                                                                                                                                    | Kind |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| `@kriyabot/rooms/room-turns` | `firstSpeakers(text, members)`, `mentionedIn(text, members)`, `unseenBy(log, botId)`, `roomTurnText(...)`, `MAX_BOT_TURNS`, `LIVE_MESSAGES` | pure |
