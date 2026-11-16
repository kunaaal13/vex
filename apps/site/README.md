# Vex waitlist

Run the site locally with a separate local D1 database:

```sh
bun install
bun run --filter @vex/site db:migrate:local
bun run --filter @vex/site preview
```

Open the local URL printed by Wrangler. `dev` runs Vite alone and does not serve the waitlist API.

The production Worker is `vex-site` in the Kartik Cloudflare account. It stores the first email, signup time and Cloudflare client IP in D1 `vex-waitlist`. Duplicate signups do not change the original record. Raw IP addresses have no automatic expiry. Wrangler's local mode uses a separate local database. The earlier `vex-site-waitlist` database is not bound to this site.

To deploy changes, build the site, apply any pending D1 migrations to `vex-waitlist` with `wrangler d1 migrations apply vex-waitlist --remote`, then run `wrangler deploy` from this directory. Review migrations and deployment before running them: they affect production. The old site can be restored from Worker deployment history; its D1 database remains separate.

The `vex-retired` Worker (`retired.wrangler.toml`) redirects the old app URL to the waitlist and returns 410 for old API requests. The old Workers, databases, and Durable Object namespaces remain in Cloudflare.

To inspect signups from this directory (the output contains personal data):

```sh
bunx wrangler d1 execute vex-waitlist --remote --command "SELECT email, ip_address, datetime(created_at / 1000, 'unixepoch') AS joined_utc FROM waitlist ORDER BY created_at DESC"
```

Rate limits and the honeypot reduce abuse but do not verify email ownership.
