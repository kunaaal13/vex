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

Set the redirect after payment on that checkout to `https://tryvex.cc/welcome`. Whop collects the payer's email, which is the address the invitation goes to.

A paid person becomes a Vex account only through an invitation: [`decideAccount`](../../packages/core/src/auth/account-policy.ts) refuses a new identity without one. There is no endpoint that mints access, because nothing here can verify a payment. The owner sends the invitation from inside Vex (`POST /api/invites`, or the invite tool in a chat), which mails it through WorkOS, and the address that paid accepts it to sign in. Automating that needs a Whop key on this Worker and a way to admit a payer, and neither exists yet.

## Deploy

From this directory, in order:

1. `bun run build`.
2. `bunx wrangler deploy` (Worker `vex-site`, routes in `wrangler.toml`).
3. `bunx wrangler deploy --config retired.wrangler.toml` if the redirect Worker changed.

Wrangler is a local dependency, so use `bunx wrangler`. Verify after deploy: `https://tryvex.cc/` shows the price and one button, `https://tryvex.cc/welcome` renders, `https://app.tryvex.cc/` 302-redirects to the site, and `https://api.tryvex.cc/` returns 410.

## Rollback

`vex-site` and `vex-retired` are independent Workers. Rolling back one restores only its own routes: `bunx wrangler deployments list`, then `bunx wrangler rollback <deployment-id>` (add `--config retired.wrangler.toml` for the redirect Worker).

The D1 database `vex-waitlist` is no longer bound to anything. It still holds the addresses people submitted to the old waitlist form; nothing reads or writes it. Delete it from the Cloudflare dashboard when those addresses are no longer wanted.
