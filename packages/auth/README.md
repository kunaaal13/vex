# @kriyabot/auth

Who is making a request, and what they may reach. Email + password through Better Auth on D1, invite-only sign-up.

| Import                          | Contents                                                                                                                                                                                  | Kind      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@kriyabot/auth/access`         | `parseAgentPath(pathname)`, `ownsInstance(userId, target)` (a user reaches only `user-hub/<userId>` and `bot-agent/<userId>:*`), `botAgentName(userId, botId)`, `parseBotAgentName(name)` | pure      |
| `@kriyabot/auth/sign-up-policy` | `decideSignUp(facts)`: owner bootstrap, invite required, invite spent once, invite email lock                                                                                             | pure      |
| `@kriyabot/auth/better-auth`    | `getAuth(env)`: the Better Auth instance (one per isolate), `AuthEnv`, `Auth`                                                                                                             | effectful |
| `@kriyabot/auth/session`        | `identify(request, env)`: the signed-in `Identity` or `null`                                                                                                                              | effectful |
| `@kriyabot/auth/invites`        | `createInvite(db, { createdBy, email? })` (owner/admin only, else `null`), `roleOf(db, userId)`                                                                                           | effectful |

- `AuthEnv` needs `DB`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and `OWNER_EMAIL`. The app's generated `Env` satisfies it.
- Sign-up requests carry `inviteCode` in the JSON body. The `user.create.before` hook decides with `decideSignUp`, then claims the invite atomically. The `after` hook writes the `user_roles` row.
- Routes using it: `apps/web/src/routes/api/auth/$.ts` (Better Auth endpoints), `apps/web/src/routes/api/invites.ts`, and `apps/web/server/entry.ts` (guards `/agents/*`).
- Better Auth checks `Origin` against `BETTER_AUTH_URL`, so calls from outside the browser need an `Origin` header.
- Design context: `docs/architecture.md` §5.
