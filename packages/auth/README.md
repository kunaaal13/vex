# @kriyabot/auth

Who is making a request, and what they may reach.

| Import                   | Contents                                                                                                                       | Kind      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@kriyabot/auth/access`  | `parseAgentPath(pathname)`, `ownsInstance(userId, target)`: a user reaches only `user-hub/<userId>` and `bot-agent/<userId>:*` | pure      |
| `@kriyabot/auth/session` | `identify(request)`: the signed-in `Identity` or `null`                                                                        | effectful |

- `identify` returns `null` for every request until phase 1 step 4 backs it with Better Auth (email + password, invite-only sign-up, `OWNER_EMAIL` becomes owner).
- Used by `apps/web/server/entry.ts` before any request reaches a Durable Object.
- Design context: `docs/architecture.md` §5.
