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

1. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill it. `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` come from the Staging application's API keys page, `WORKOS_COOKIE_PASSWORD` is `openssl rand -hex 32`, and `VEX_ORIGIN` is `http://localhost:3000`. `WHOP_API_KEY` and `WHOP_PLAN_ID` are optional and only make `/welcome` able to check a purchase.
2. `bun run db:migrate:local` from `apps/api`, then `bun run dev` and `bun run desktop` against the same origin.
3. Set `OWNER_EMAIL` to the address you will sign in with. That first sign-in creates the owner; later accounts need an invitation.

For a local WorkOS emulator instead of Staging, set `WORKOS_DEV_PORT` to its port and use its test key. The Worker accepts that binding only for an HTTP loopback `VEX_ORIGIN` and an `sk_test_` key.

## Buying in

Vex is sold through Whop, and the buyer has to get in without a person in the middle. The Worker serves `/welcome`, Whop's post-purchase redirect points at it, and the page turns the address that paid into the invitation that opens an account.

- Plan: `plan_YddLZ7vnfOv41` (`Vex Beta`, $29 monthly) in account `biz_pJYgbSR7jjfhce`. Checkout: <https://whop.com/checkout/plan_YddLZ7vnfOv41>.
- Redirect after checkout, set on the plan in the Whop dashboard: `https://vex-api.kartik-9f9.workers.dev/welcome`. The Worker has no custom domain, so the `workers.dev` origin is the one Whop must send buyers to.
- Bindings, both Worker secrets: `WHOP_API_KEY` is an account API key from <https://whop.com/dashboard/developer> with `member:basic:read` and `member:email:read`, and `WHOP_PLAN_ID` is the plan above. Until both are set, `/welcome` answers that it cannot check a purchase and logs which name is missing.
- The check is `GET https://api.whop.com/api/v1/members` filtered to `membership_status=active` on that plan, queried by the submitted address. A member must come back with that exact address, so a name match, an address on another product in the same account, or a lapsed membership all refuse. A Whop outage refuses too, and says to try again.
- Nothing else stands between the page and an invitation: no invoice number, no signed token from the checkout redirect. What stops a stranger is that the check only passes for a live subscription, and the invitation is mailed to the address that holds it, so filling the form in for a buyer's address sends that buyer mail and gives the sender nothing. Because the page answers whether an address subscribes, it is capped by `recordWelcomeAttempt` in `@vex/server/auth/welcome-limit`: 10 attempts per address and 30 per caller in an hour, counted in `welcome_attempts`, and the caller is keyed by a hash of `CF-Connecting-IP`. An attempt over the cap never reaches Whop.
- A renewing customer already has a WorkOS identity, and WorkOS cannot invite one. The page asks `listUsers` first and answers "You already have an account" with a sign-in button instead of letting the invitation fail as an outage.

## Production

The published Worker (`vex-api`) stores `WORKOS_CLIENT_ID`, `WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD` and `WORKOS_WEBHOOK_SECRET` as Worker secrets, with `VEX_ORIGIN` set to its own origin and the production application's HTTPS callback and sign-out URIs registered. AuthKit is free up to one million monthly active users; production needs billing details on the WorkOS account. Enterprise SSO and custom domains are separate products.

## Moving existing accounts

Wrangler applies pending migrations in filename order, so `bun run db:migrate:remote` would run the destructive `0004_drop-better-auth.sql` before `0005_workos-revocations.sql` and before a single identity is imported. The cutover applies one file at a time with `wrangler d1 execute --file` and records each one in `d1_migrations`. Every command below runs from `apps/api` and names the migration by its path from there.

Three things this cutover does not do. Outstanding Vex invite codes do not survive `0004`, so send WorkOS invitations for anyone still waiting to join before step 6. Passwords do not move, so imported people either get a supported password hash imported into AuthKit or verify their email and reset through AuthKit's own mail. And everyone signs in again, so check desktop sign-in and restart, browser sign-in for MCP consent, an invited member joining, sign-out, and a session revoked from the WorkOS dashboard once it is done.

1. Back up D1. `0004` drops tables and the only way back is this export.

   ```sh
   bunx wrangler d1 export kriyabot-core --remote --output ../../vex-cutover.sql
   ```

2. Apply the first additive migration and record it. The recording is `INSERT OR IGNORE`, so running it twice is harmless.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --file=../../packages/server/migrations/0003_workos.sql
   bunx wrangler d1 execute kriyabot-core --remote --command "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0003_workos.sql')"
   ```

3. Apply the second additive migration and record it.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --file=../../packages/server/migrations/0005_workos-revocations.sql
   bunx wrangler d1 execute kriyabot-core --remote --command "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0005_workos-revocations.sql')"
   ```

4. In the target WorkOS environment, import each account with its email, name, verification state, and its Vex `user.id` as the WorkOS `external_id`. That external id is the only thing that links an imported identity to its existing Vex rows; if a WorkOS account already exists for the email, review the match before setting it.

5. Deploy the new Worker and the `0.2.0` desktop release, and sign in as one imported account. Check that it reaches the same Vex `user.id` with the same bots, attachments and role, that the desktop restarts signed in, and that MCP consent works. The deploy replaces the old Worker, so password sign-in stops serving at this point; what survives is the old data, which is what a rollback of the deploy needs. Nothing is lost yet, so a failure here is a rollback.

6. Only then remove the old credentials, and record that too.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --file=../../packages/server/migrations/0004_drop-better-auth.sql
   bunx wrangler d1 execute kriyabot-core --remote --command "INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0004_drop-better-auth.sql')"
   ```

7. Reconcile the ledger against the schema. This one command is both the check and the recovery: it records a stage only when that stage's complete schema is present, indexes included, and skips what is already recorded, so it is safe at any point.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --command "
   INSERT OR IGNORE INTO d1_migrations (name) SELECT '0003_workos.sql'
   WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE name = 'user' AND sql LIKE '%workos_user_id%')
     AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workos_sessions')
     AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'user_workos_user_id_unique')
     AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'workos_sessions_provider_idx')
     AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'workos_sessions_expiry_idx')
     AND EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'workos_sessions_redeem_idx');
   INSERT OR IGNORE INTO d1_migrations (name) SELECT '0005_workos-revocations.sql'
   WHERE EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'workos_revocations')
     AND EXISTS (SELECT 1 FROM d1_migrations WHERE name = '0003_workos.sql');
   INSERT OR IGNORE INTO d1_migrations (name) SELECT '0004_drop-better-auth.sql'
   WHERE NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name IN ('session', 'account', 'verification', 'invites'))
     AND EXISTS (SELECT 1 FROM d1_migrations WHERE name = '0003_workos.sql');
   "
   ```

8. Print every stage the ledger is still missing. An empty answer is the only thing that allows the next command.

   ```sh
   bunx wrangler d1 execute kriyabot-core --remote --json --command "
   SELECT stage.column1 AS missing FROM (VALUES ('0000_init.sql'), ('0001_bot-templates.sql'), ('0002_usage-caps.sql'), ('0003_workos.sql'), ('0004_drop-better-auth.sql'), ('0005_workos-revocations.sql')) AS stage
   WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE d1_migrations.name = stage.column1)
   "
   ```

   If it names anything, stop. A named file is either unapplied or its schema is incomplete, and `0004` in that list means the cutover is not finished: apply the stage with its `--file` command, run step 7 again, then repeat this step. This is the gate in front of apply-all, and it exists because `migrations apply` would otherwise run a destructive migration because somebody read too fast.

9. Only with an empty answer from step 8, let wrangler confirm it has nothing left to do.

   ```sh
   bunx wrangler d1 migrations apply kriyabot-core --remote
   ```

   It must answer `No migrations to apply!`.

A database with no legacy accounts skips all of this: `bun run db:migrate:remote` applies the six files in order and there is nothing to strand. Step 8 is still the way to confirm the ledger afterwards.

- [WorkOS environments](https://workos.com/docs/authkit/environments)
- [Invite-only AuthKit](https://workos.com/docs/authkit/invite-only-signup)
- [Import users](https://workos.com/docs/migrate/other-services)
