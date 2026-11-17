# WorkOS setup

AuthKit is the only sign-in. This page is what the dashboard must hold, what `.dev.vars` needs, and how existing accounts move over. [Auth](../packages/server/docs/auth.md) owns the code.

## Vex's WorkOS environments

| Project | Environment | Client id                           | Used for             |
| ------- | ----------- | ----------------------------------- | -------------------- |
| Vex     | Vex Desktop | `client_01M7MCK4KWX89CGKQX1VX7522W` | the published Worker |
| Vex     | Staging     | `client_01KVMFEGS20GP09GNHJ28MNN7B` | local development    |

Use each environment's **default application**. WorkOS issues User Management access tokens for it, and `verifyAccessToken` rejects a token whose audience is a different application in the same environment, so a second application in one environment can never sign anyone in. An API key must come from that same default application: a key created for another application fails the exchange with `invalid_client`.

Staging's default application is still named "gmail.com's Application" and also serves another Worker. It carries the local redirects `http://localhost:3000/auth/workos/callback` and `http://localhost:3001/auth/workos/callback` (each with `127.0.0.1`), the initiate login URI `http://localhost:3001/sign-in`, and the sign-out URIs `http://localhost:3000/download` and `http://localhost:3001/download`. Add the same three for each new Worker origin, with the Worker's own origin in place of `localhost:3000`.

Dashboard settings the code depends on:

- Authentication methods: Email + Password and Magic Auth are on in Staging. Google sign-in needs its own OAuth client registered as a WorkOS OAuth provider; until it exists, sign-in is email and password, and magic codes.
- Invitations: application-wide (no organization), sent by WorkOS. Vex creates an account only for an accepted invitation or the first owner.
- Sign-up: leave it on in Staging so the first owner can be created; in production either pre-create the owner address or keep public sign-up on and rely on Vex's invite policy, which refuses an uninvited identity.
- Sessions: AuthKit's session lifetime is what Vex inherits; the local `workos_sessions` row lives at most seven days and is refreshed through the sealed session.
- Webhook: `<worker-origin>/auth/workos/events` for `session.revoked` and `user.deleted`, with its signing secret in `WORKOS_WEBHOOK_SECRET`. It needs a WorkOS-reachable HTTPS Worker; without the secret the endpoint answers 404.

## Local setup

1. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill it. `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` come from the Staging application's API keys page, `WORKOS_COOKIE_PASSWORD` is `openssl rand -hex 32`, and `VEX_ORIGIN` is `http://localhost:3000`.
2. `bun run db:migrate:local` from `apps/api`, then `bun run dev` and `bun run desktop` against the same origin.
3. Set `OWNER_EMAIL` to the address you will sign in with. That first sign-in creates the owner; later accounts need an invitation.

For a local WorkOS emulator instead of Staging, set `WORKOS_DEV_PORT` to its port and use its test key. The Worker accepts that binding only for an HTTP loopback `VEX_ORIGIN` and an `sk_test_` key.

## Production

The published Worker (`vex-api`) stores `WORKOS_CLIENT_ID`, `WORKOS_API_KEY` and `WORKOS_WEBHOOK_SECRET` as Worker secrets, with `VEX_ORIGIN` set to its own origin and the production application's HTTPS callback and sign-out URIs registered. AuthKit is free up to one million monthly active users; production needs billing details on the WorkOS account. Enterprise SSO and custom domains are separate products.

## Moving existing accounts

1. Back up D1 and apply migrations `0003_workos` (adds `workos_user_id` and `workos_sessions`) then `0004_drop_better_auth` (drops `session`, `account`, `verification` and `invites`). Apply them in one cutover: `0004` removes the old password credentials.
2. In the target WorkOS environment, import each account with its email, name, verification state, and its Vex `user.id` as the WorkOS `external_id`. That external id is the only thing that links an imported identity to its existing Vex rows; if a WorkOS account already exists for the email, review the match before setting it.
3. Outstanding Vex invite codes will not survive `0004`. Send WorkOS invitations for anyone still waiting to join before cutover.
4. Passwords do not move. Imported people either import a supported password hash into AuthKit or verify their email and reset through AuthKit's own mail.
5. Everyone signs in again. Check desktop sign-in and restart, browser sign-in for MCP consent, an invited member joining, sign-out, and a session revoked from the WorkOS dashboard.

- [WorkOS environments](https://workos.com/docs/authkit/environments)
- [Invite-only AuthKit](https://workos.com/docs/authkit/invite-only-signup)
- [Import users](https://workos.com/docs/migrate/other-services)
