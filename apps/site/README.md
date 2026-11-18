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

## Hero mark

The home page's mark is a liquid-metal disc drawn in WebGL2 (`src/mark.ts`). Its stripe material is
Paper Shaders' `liquidMetal` fragment shader, Apache-2.0, as shipped inside `metal-fx` 2.0.11 (see
that package's `NOTICE`); the site copies the shader rather than the React component so the effect
costs about 3 kB gzipped and no React runtime. It paints one still frame under reduced motion, and
falls back to the 2D orb in `src/orb.ts` when WebGL2 is unavailable.

`bun run build` then `bun scripts/shoot.ts --out <dir>` captures the page at 390x844 and 1280x800 in
both appearances, writes the PNGs and a `measurements.json` beside them, and needs Google Chrome.

## Deploy

From this directory, run `bun run build` and `bunx wrangler deploy`. Verify the homepage and `/welcome` in the selected mode. For a fresh local database, run `bunx wrangler d1 migrations apply vex-waitlist --local` before serving the site.

## Rollback

Run `bunx wrangler versions list` and `bunx wrangler rollback <version-id>` for the Worker you need to roll back. Use `--config retired.wrangler.toml` for `vex-retired`. To restore a custom domain assignment, use the Cloudflare dashboard and verify the hostname after the change. Worker version rollback leaves domain assignments in place.
