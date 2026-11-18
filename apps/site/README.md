# Vex site

The marketing site: one page, one price, one button into Whop. No database and no server state.

```sh
bun install
bun run --filter @vex/site dev      # Vite, static pages only
bun run --filter @vex/site preview  # build, then serve through Wrangler
bun run --filter @vex/site build
```

## Payment

The button on `index.html` points at the Whop checkout link for the Vex Beta plan, `https://whop.com/checkout/plan_YddLZ7vnfOv41`: $29 a month on a 30 day billing period, on the existing Whop business, with the product page at `https://whop.com/vex-beta`. The link has the shape `https://whop.com/checkout/<plan_id>/`, where the id starts `plan_`, and `index.html` is the only place it is written.

Use `https://app.tryvex.cc/welcome` for checkout and receipt links. The site's `/welcome` route also forwards buyers there.

## Deploy

Before publishing the buy button, confirm that `app.tryvex.cc` serves `vex-api` and that the additive D1 migrations are applied. Set the Whop checkout redirect to `https://app.tryvex.cc/welcome` and configure the dedicated WorkOS invitation issuer and required MFA. Use an approved checkout to verify that the buyer gets the invitation, signs in, and receives a real reply. See [buying in](../../docs/workos.md#buying-in) for the app setup.

From this directory, in order:

1. `bun run build`.
2. `bunx wrangler deploy` (Worker `vex-site`, routes in `wrangler.toml`).
3. `bunx wrangler deploy --config retired.wrangler.toml` if the former API Worker changed.

Verify that `https://tryvex.cc/welcome` directs buyers to `https://app.tryvex.cc/welcome` and that `https://api.tryvex.cc/` returns 410.

## Rollback

Run `bunx wrangler versions list` and `bunx wrangler rollback <version-id>` for the Worker you need to roll back. Use `--config retired.wrangler.toml` for `vex-retired`. To restore a custom domain assignment, use the Cloudflare dashboard and verify the hostname after the change. Worker version rollback leaves domain assignments in place.

The D1 database `vex-waitlist` is no longer bound to anything. It still holds the addresses people submitted to the old waitlist form; nothing reads or writes it. Delete it from the Cloudflare dashboard when those addresses are no longer wanted.
