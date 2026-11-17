# WorkOS setup

AuthKit is the only sign-in. This page is what the dashboard must hold, what `.dev.vars` needs, and how existing accounts move over. [Auth](../packages/server/docs/auth.md) owns the code.

## Vex's WorkOS environments

| Project | Environment | Client id                           | Used for             |
| ------- | ----------- | ----------------------------------- | -------------------- |
| Vex     | Vex Desktop | `client_01M7MCK4KWX89CGKQX1VX7522W` | the published Worker |
| Vex     | Staging     | `client_01KVMFEGS20GP09GNHJ28MNN7B` | local development    |

Use each environment's **default application**. In SDK 12.3.0 `verifyAccessToken` checks the signature against the client's JWKS (`/sso/jwks/<clientId>`), the expiry, and the issuer when the client was constructed with one, which `packages/server/src/auth/workos.ts` does; it does not check the audience. The pinned issuer is what refuses a token minted for another application. An API key must come from that same default application: a key created for another application fails the exchange with `invalid_client`.

Staging's default application is still named "gmail.com's Application" and also serves another Worker. It carries the local redirects `http://localhost:3000/auth/workos/callback` and `http://localhost:3001/auth/workos/callback` (each with `127.0.0.1`), the initiate login URI `http://localhost:3001/sign-in`, and the sign-out URIs `http://localhost:3000/download` and `http://localhost:3001/download`. Add the same three for each new Worker origin, with the Worker's own origin in place of `localhost:3000`.

Dashboard settings the code depends on:

- Authentication methods: Email + Password and Magic Auth are on in Staging. Google sign-in needs its own OAuth client registered as a WorkOS OAuth provider; until it exists, sign-in is email and password, and magic codes.
- Invitations: application-wide (no organization), sent by WorkOS. Vex creates an account only for an accepted invitation or the first owner.
- Sign-up: leave it on in Staging so the first owner can be created; in production either pre-create the owner address or keep public sign-up on and rely on Vex's invite policy, which refuses an uninvited identity. Vex checks the invitation's accepted user id against the signing-in identity, so an invitation accepted by someone else does not open the door.
- Invitations in the app: WorkOS invitation emails are the only way in. The Worker cannot pass an invitation token into the AuthKit authorization URL, because the User Management `getAuthorizationUrlWithPKCE` in SDK 12.3.0 accepts `prompt` and an organization but drops `invitationToken`.
- What ends what: a revoked or deleted identity loses every credential and every socket for the account, because the socket check asks whether the account still holds one. Signing out on one device ends that device's credential and closes its sockets only; the app drops its own stored token, and the person's other devices stay signed in until they sign out there or the session ends at WorkOS.
- Webhook delivery: revocation is only as good as it is prompt. A `session.revoked` or `user.deleted` delivery records the provider id in `workos_revocations` before it deletes anything, so a callback that was mid-exchange cannot issue a credential for it. Without the webhook secret the endpoint answers 404 and that guarantee is gone, so set it before cutover.
- Sessions: AuthKit's session lifetime is what Vex inherits; the local `workos_sessions` row lives at most seven days and is refreshed through the sealed session. Sign-out ends the local row first and revokes at WorkOS best effort, so a provider outage cannot keep a signed-out device signed in.
- Webhook: `<worker-origin>/auth/workos/events` for `session.revoked` and `user.deleted`, with its signing secret in `WORKOS_WEBHOOK_SECRET`. It needs a WorkOS-reachable HTTPS Worker; without the secret the endpoint answers 404.

## Local setup

1. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill it. `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` come from the Staging application's API keys page, `WORKOS_COOKIE_PASSWORD` is `openssl rand -hex 32`, and `VEX_ORIGIN` is `http://localhost:3000`.
2. `bun run db:migrate:local` from `apps/api`, then `bun run dev` and `bun run desktop` against the same origin.
3. Set `OWNER_EMAIL` to the address you will sign in with. That first sign-in creates the owner; later accounts need an invitation.

For a local WorkOS emulator instead of Staging, set `WORKOS_DEV_PORT` to its port and use its test key. The Worker accepts that binding only for an HTTP loopback `VEX_ORIGIN` and an `sk_test_` key.

## Production

The published Worker (`vex-api`) stores `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` and `WORKOS_WEBHOOK_SECRET` as Worker secrets, with `VEX_ORIGIN` set to its own origin and the production application's HTTPS callback and sign-out URIs registered. AuthKit is free up to one million monthly active users; production needs billing details on the WorkOS account. Enterprise SSO and custom domains are separate products.

## Moving existing accounts

Wrangler applies pending migrations in filename order, so `bun run db:migrate:remote` would run the destructive `0004_drop-better-auth.sql` before `0005_workos-revocations.sql` and before a single identity is imported. The cutover therefore applies one file at a time with `wrangler d1 execute --file`, and records each one in `d1_migrations` so the next deploy does not run it again. Every command below runs from `apps/api`.

1. Back up D1. `0004` drops tables and there is no undo except this export.

   ```sh
   bunx wrangler d1 export kriyabot-core --remote --output ../../vex-cutover.sql
   ```

2. Apply the two additive migrations, with the old Worker still serving.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --file=../packages/server/migrations/0003_workos.sql
   bunx wrangler d1 execute kriyabot-core --remote --file=../packages/server/migrations/0005_workos-revocations.sql
   ```

3. In the target WorkOS environment, import each account with its email, name, verification state, and its Vex `user.id` as the WorkOS `external_id`. That external id is the only thing that links an imported identity to its existing Vex rows; if a WorkOS account already exists for the email, review the match before setting it.

4. Deploy the new Worker and the `0.2.0` desktop release, and sign in as one imported account. Check that it reaches the same Vex `user.id` with the same bots, attachments and role, that the desktop restarts signed in, and that MCP consent works. The old Worker and its password credentials still serve during this step, so a failure here rolls back a deploy rather than losing data.

5. Only then remove the old credentials.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --file=../packages/server/migrations/0004_drop-better-auth.sql
   ```

6. Record the three files so the next `db:migrate:remote` does not try to apply them again, and confirm it has nothing left to do.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --command "INSERT INTO d1_migrations (name, applied_at) VALUES ('0003_workos.sql', CURRENT_TIMESTAMP), ('0004_drop-better-auth.sql', CURRENT_TIMESTAMP), ('0005_workos-revocations.sql', CURRENT_TIMESTAMP)"
   bunx wrangler d1 migrations apply kriyabot-core --remote
   ```

   The second command must answer `No migrations to apply!`. If it instead fails on an existing table, step 6 did not run.

7. Outstanding Vex invite codes do not survive `0004`. Send WorkOS invitations for anyone still waiting to join before step 5.

8. Passwords do not move. Imported people either import a supported password hash into AuthKit or verify their email and reset through AuthKit's own mail.

9. Everyone signs in again. Check desktop sign-in and restart, browser sign-in for MCP consent, an invited member joining, sign-out, and a session revoked from the WorkOS dashboard.

A database with no legacy accounts skips all of this: `bun run db:migrate:remote` applies the four files in order and there is nothing to strand.

- [WorkOS environments](https://workos.com/docs/authkit/environments)
- [Invite-only AuthKit](https://workos.com/docs/authkit/invite-only-signup)
- [Import users](https://workos.com/docs/migrate/other-services)
