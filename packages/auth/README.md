# @kriyabot/auth

Who is making a request, and what they may reach. Email + password through Better Auth on D1, invite-only sign-up.

| Import                          | Contents                                                                                                                                                                                                                                                                        | Kind                  |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `@kriyabot/auth/access`         | `parseAgentPath(pathname)`, `ownsInstance(userId, target)` (a user reaches only `user-hub/<userId>`, `bot-agent/<userId>:*` and `room-agent/<userId>:*`), `botAgentName(userId, botId)`, `parseBotAgentName(name)`, `roomAgentName(userId, roomId)`, `parseRoomAgentName(name)` | pure                  |
| `@kriyabot/auth/sign-up-policy` | `decideSignUp(facts)`: owner bootstrap, invite required, invite spent once, invite email lock                                                                                                                                                                                   | pure                  |
| `@kriyabot/auth/better-auth`    | `getAuth(env)`: the Better Auth instance (one per isolate), `AuthEnv`, `Auth`                                                                                                                                                                                                   | effectful             |
| `@kriyabot/auth/session`        | `identify(request, env)`: the signed-in `Identity` or `null`                                                                                                                                                                                                                    | effectful             |
| `@kriyabot/auth/invites`        | `createInvite(db, { createdBy, email? })` (owner/admin only, else `null`), `roleOf(db, userId)`                                                                                                                                                                                 | effectful             |
| `@kriyabot/auth/usage`          | `claimTurn(db, userId, now)` (counts a turn unless the user is turned off or at their monthly cap, then returns why), `refusalText`, `addTokens`, `isDisabled`, `listPeople(db, now)` → `Person[]`, `setLimit`, `monthOf`, `monthEnd`                                           | effectful             |
| `@kriyabot/auth/turn-token`     | `mintTurnToken(secret, claims)`, `verifyTurnToken(secret, token, now)` → `TurnClaims` or null, `TURN_TOKEN_TTL_MS` (30 min). HMAC-SHA256 over `{ userId, botId, threadId, turnId, exp }` with `GATEWAY_SECRET`                                                                  | effectful (WebCrypto) |

- `AuthEnv` needs `DB`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `OWNER_EMAIL`. The app's generated `Env` satisfies it.
- Sign-up requests carry `inviteCode` in the JSON body. The `user.create.before` hook decides with `decideSignUp`, then claims the invite atomically. The `after` hook writes the `user_roles` row.
- `/gw/mcp` authenticates with a turn token (`Authorization: Bearer …`), not a session: the entry verifies it, then forwards to the BotAgent named in the claims.
- Routes using it: `apps/web/src/routes/api/auth/$.ts` (Better Auth endpoints), `apps/web/src/routes/api/invites.ts`, and `apps/web/server/entry.ts` (guards `/agents/*`).
- Better Auth checks `Origin` against `BETTER_AUTH_URL`, so calls from outside the browser need an `Origin` header.
- Design context: `docs/architecture.md` §5.
