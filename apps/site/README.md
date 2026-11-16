# Vex waitlist

Run the site locally with a separate local D1 database:

```sh
bun install
bun run --filter @vex/site db:migrate:local
bun run --filter @vex/site preview
```

Open the local URL printed by Wrangler. `dev` runs Vite alone and does not serve the waitlist API.

The production Worker is `vex-site` in the Kartik Cloudflare account. It stores the first email, signup time and Cloudflare client IP in D1 `vex-waitlist`. Duplicate signups do not change the original record. Raw IP addresses have no automatic expiry. Wrangler's local mode uses a separate local database. The earlier `vex-site-waitlist` database is not bound to this site.

To deploy changes from this directory (`apps/site`), in order:

1. Build the site: `bun run build`.
2. Apply any pending D1 migrations to `vex-waitlist`: `bunx wrangler d1 migrations apply vex-waitlist --remote`.
3. Deploy the site Worker `vex-site` (uses `wrangler.toml`): `bunx wrangler deploy`.
4. Deploy the separate redirect Worker `vex-retired`: `bunx wrangler deploy --config retired.wrangler.toml`.

Wrangler is a local dependency, so use `bunx wrangler` (not bare `wrangler`). Review migrations and both deployments before running them: they affect production.

Verify after deploy: `https://tryvex.cc/` and `https://www.tryvex.cc/` serve the waitlist; `https://app.tryvex.cc/` 302-redirects to the waitlist on GET and HEAD; `https://api.tryvex.cc/` returns 410. To stream retired-Worker logs: `bunx wrangler tail --config retired.wrangler.toml`.

The `vex-retired` Worker (`retired.wrangler.toml`) redirects the old app URL to the waitlist and returns 410 for old API requests. The old Workers, databases, and Durable Object namespaces remain in Cloudflare.

## Rollback

The two Workers are independent. Rolling back `vex-site` from Worker deployment history restores only its routes (`tryvex.cc/*`, `www.tryvex.cc/*`); it does not restore routes owned by `vex-retired` (`app.tryvex.cc`, `api.tryvex.cc/*`). Worker history never rolls back D1, so `vex-waitlist` keeps all its current signups.

- Restore the site Worker: `bunx wrangler deployments list`, then `bunx wrangler rollback <deployment-id>` (default `wrangler.toml`, Worker `vex-site`).
- Restore the retired Worker: `bunx wrangler deployments list --config retired.wrangler.toml`, then `bunx wrangler rollback <deployment-id> --config retired.wrangler.toml`. Run both steps if both Workers changed.
- Leave `vex-waitlist` untouched during a Worker rollback. Do not restore it from a backup: that can drop signups made since. `INSERT OR IGNORE` preserves the original row for each address; the signup query below shows the current rows.

To inspect signups from this directory (the output contains personal data):

```sh
bunx wrangler d1 execute vex-waitlist --remote --command "SELECT email, ip_address, datetime(created_at / 1000, 'unixepoch') AS joined_utc FROM waitlist ORDER BY created_at DESC"
```

Rate limits and the honeypot reduce abuse but do not verify email ownership.
