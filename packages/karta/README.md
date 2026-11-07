# @kriyabot/karta

Karta, the built-in bot that sets up the user's Kriya by conversation: its fixed role, its management tools, the setup notes it reads each turn, and how its tool calls run.

| Import                     | Contents                                                                                                                                                                                                                                              | Kind                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `@kriyabot/karta/role`     | `KARTA_ROLE` (used in place of the stored role every turn), `KARTA_NAME`, `KARTA_AVATAR`, `KARTA_STARTERS`, `KARTA_FREE_MODEL`                                                                                                                        | data                    |
| `@kriyabot/karta/tools`    | `KARTA_TOOLS` (rows), `KARTA_ADMIN_TOOLS` (people, invites, caps, turning someone off: owner and admins only), `KartaInputs` (zod per tool), `KartaRoutine`, `isKartaTool`, `KartaToolName`, rule keys `KARTA_READ` / `KARTA_CHANGE` / `KARTA_DELETE` | data                    |
| `@kriyabot/karta/snapshot` | `Setup`, `setupNote(setup)` (the `[Setup]` note after each user message), `overviewText`, `botText`, `usualEngine`, `engineName`                                                                                                                      | pure                    |
| `@kriyabot/karta/describe` | `describeKartaCall(name, input)`: approval-card text in the user's words, or null                                                                                                                                                                     | pure                    |
| `@kriyabot/karta/run`      | `runKartaTool(deps, name, input)` → `{ ok, output }` for bots, routines, skills, chats, services (vetted directory only), templates and rooms; `KartaDeps`, `BotHandle` (the UserHub and BotAgent calls it needs, injected by the BotAgent)           | pure (effects injected) |

- Reads (`karta-read`) run on their own, changes (`karta`) ask on a card, deletes (`karta-delete`) ask every time.
- Everything the model reads here (role, tool descriptions) is written by the writing-for-agents skill.
