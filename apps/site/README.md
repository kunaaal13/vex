# Vex site

The homepage redirects signed-in browsers before serving HTML. The `LANDING_SESSION` service
binding checks a routing-only cookie against the app's live session. The app cookie stays host-only.
Deploy the API with the `LandingSession` entrypoint before deploying the site. Browsers with older
sessions get the routing cookie from their next app session check or the homepage's legacy probe.
If the binding cannot answer, the homepage serves the waitlist or the configured checkout.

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

The mark has two states and one box. At rest it is the animated dotted orb (`src/orb.ts`): the
engine's `composing` geometry at the Dock icon's options (`apps/desktop/src/main/app-icon.ts`, the
`rBase`/`rDepth` 1.22 lift), started at phase 0.6 and advanced at the preset's own speed, scaled 1.172
so its silhouette lands on the disc's painted edge, which is 0.458 of the box rather than the 0.448
its mask cuts at. The metal disc is the state the mark enters when a person acts — focus the field, or
submit — and it settles back to the orb on blur and on success. If the orb chunk never arrives the CSS
disc stays visible and no loop runs, and if the shader cannot start the orb is the whole mark.

The disc is WebGL2 (`src/mark.ts`). Its stripe material is Paper Shaders' `liquidMetal` fragment
shader, Apache-2.0, as shipped inside `metal-fx` 2.0.11 (see that package's `NOTICE`); the site copies
the shader rather than the React component so the effect costs about 3.4 kB gzipped and no React
runtime. `src/hero.ts` owns the single clock: during a change the orb cuts its dots out of the very
frame of metal that is fading (`destination-in` over the sampled canvas), so the mark changes
substance rather than swapping pictures. Reduced motion switches states with no tween and paints one
still frame of each; every loop stops when the tab is hidden, the mark is off screen, or the window
loses focus. Without WebGL2 the orb is the whole mark (`fallback`).

The one action carries the same substance: the email field sits in a 2 px liquid-metal bezel and the
button in the same rim. The rim is two layers — a static machined ramp from a lit side to a shadow
side (`--metal`), and one specular stop with a long falloff (`--sheen`) that crosses it once when the
field takes focus or the button is hovered or focused. Both are appearance-aware: against the light
page a bright rim would vanish between two near-whites 0.06 apart, so light draws dark steel whose
every band still clears 3:1 against the page and the fill. Without `@property` support the rim keeps
its colour and does not move.

`bun run build` then `bun scripts/shoot.ts --out <dir>` captures the page at 390x844 and 1280x800 in
both appearances in eleven states (rest, focus, mid-morph, sending, done, reduced motion at rest and
focused, reduced sending and done, no-WebGL2, and the orb chunk blocked), writes the PNGs and a
`measurements.json` beside them, and needs Google Chrome. Pass `--url` to measure a running Worker
instead of `dist/`.

## Deploy

The [release workflow](../../.github/workflows/release.yml) checks PRs and pushes to `main`. To
enable production deploys, restrict the GitHub `production` environment to `main`, set its
`CLOUDFLARE_ACCOUNT_ID` variable, and add its `CLOUDFLARE_DEPLOY_TOKEN` secret. Scope the token to
the Vex account and zone with Workers Scripts Edit, Workers Routes Edit, and D1 Read. Then set the
repository variable `VEX_AUTO_DEPLOY` to `true`.

The workflow stops when either production database has pending migrations. Apply them through the
normal database release process, then dispatch **Verify and release** on `main`. The workflow deploys
the app and runner downloads first, then the public site. It verifies that `/welcome` redirects
to the waitlist. Desktop binaries use a separate release process.

From this directory, run `bun run build` and `bunx wrangler deploy`. Verify the homepage and `/welcome` in the selected mode. For a fresh local database, run `bunx wrangler d1 migrations apply vex-waitlist --local` before serving the site.

## Rollback

Run `bunx wrangler versions list` and `bunx wrangler rollback <version-id>` for the Worker you need to roll back. Use `--config retired.wrangler.toml` for `vex-retired`. To restore a custom domain assignment, use the Cloudflare dashboard and verify the hostname after the change. Worker version rollback leaves domain assignments in place.
