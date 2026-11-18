# Vex site

The marketing site uses one design for the waitlist and paid checkout.

```sh
bun install
bun run --filter @vex/site dev      # Vite, static pages only
bun run --filter @vex/site preview  # build, then serve through Wrangler
bun run --filter @vex/site build
```

## Access mode

Waitlist is the default. It saves signups to the existing `vex-waitlist` D1 database and keeps previous entries. The public form uses a rate limit and stores each email once.

In Cloudflare, open **Workers & Pages → vex-site → Settings → Runtime variables and secrets**. Set the production text variable `VEX_SITE_MODE` to `checkout` and deploy the variable change to show the Whop button and buyer welcome redirect. Set it to `waitlist` to reopen the form. Wrangler preserves the dashboard setting.

Before turning on checkout, complete the [paid onboarding checks](../../docs/workos.md#buying-in) with an approved test buyer.

## Deploy

From this directory, run `bun run build` and `bunx wrangler deploy`. Verify the homepage and `/welcome` in the selected mode. For a fresh local database, run `bunx wrangler d1 migrations apply vex-waitlist --local` before serving the site.

## Rollback

Run `bunx wrangler versions list` and `bunx wrangler rollback <version-id>` for the Worker you need to roll back. Use `--config retired.wrangler.toml` for `vex-retired`. To restore a custom domain assignment, use the Cloudflare dashboard and verify the hostname after the change. Worker version rollback leaves domain assignments in place.
