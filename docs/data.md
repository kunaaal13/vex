# Where Vex's data lives

D1 owns accounts, billing, and turn admission. Each bot's own Durable Object holds its turn history.
Product analytics go to PostHog as explicit events; no Vex database stores them.

## What lives where

| Store                | What                                                                                                                                             | Why it is there                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 `vex-core`        | `user`, `workos_sessions`, `workos_revocations`, `welcome_attempts`, `whop_buyers`, `user_roles`, `user_limits`, `usage_months`, `bot_templates` | Every request reads some of it before it does anything: the session, the role, whether the account is off, how many turns it has left. `claimTurn` is a conditional insert that bills a turn only if a cap allows it, which needs one database deciding, not two. |
| BotAgent (per bot)   | Threads, turns, the event log and its projections, permission audits, consents, routines, webhooks                                               | Owned by the bot, written inside the turn's transaction, free per row, and consistent with the events they describe. Turning a chat over is one object.                                                                                                           |
| UserHub (per user)   | Bots, rooms, projects, skills, memory, standing permissions, commitments, notifications, desk                                                    | Same reason: per-account state that the user's own requests mutate together.                                                                                                                                                                                      |
| RoomAgent (per room) | Room messages and client-id deduplication                                                                                                        | Room-scoped, small, and read while the room is open.                                                                                                                                                                                                              |
| R2 `vex-blobs`       | Attachment bytes, conversion data, bot files                                                                                                     | The blob store holds file contents.                                                                                                                                                                                                                               |
| OAUTH_KV             | MCP connector callback routing                                                                                                                   | The callback uses the server ID to find its UserHub.                                                                                                                                                                                                              |

## Schema changes ship before the code that needs them

The release workflow refuses to deploy while a D1 migration is pending, so `vex-core` and
`vex-waitlist` migrations are applied by hand ahead of the release that uses them. Until that
release is live, and again after a rollback, the previous Worker runs against the new schema. Every
migration is therefore additive and backward compatible: add tables, nullable columns or columns
with defaults, and indexes. Removing or renaming a column, tightening a constraint, or changing what
a value means takes two releases: first ship code that no longer reads or writes the old form, then
migrate it away.

## Product analytics

The site and app Workers send explicit events to PostHog. Set the same `POSTHOG_PROJECT_TOKEN` and
random `POSTHOG_IDENTITY_SECRET` as secrets on both Workers. Set `POSTHOG_REGION` to `eu` for an EU
project. The default is `us`. Either missing secret leaves server capture off.

Set `POSTHOG_REPLAY_ENABLED=1` on each Worker to offer browser analytics and masked replay.
The public site and signed-in app load the bundled recorder only when configured.
The PostHog project controls replay sampling. Use a separate project token or a local stand-in
for development. With no token, local runs send no data.

- `vex_site_view` records the page, device category and allowlisted acquisition source and channel.
  Internal navigation has its own source label. Link site events to new waitlist entries by PostHog
  session ID. Eligible tabs select that ID before the recorder loads, so analytics does not delay
  signup. A missing page view still leaves the server's signup count intact.
- `vex_site_action` counts named controls and waitlist form steps. `vex_site_leave` reports the
  duration of each visible interval when the page becomes hidden or starts to unload.
  Switching tabs can end one interval and returning starts another in the same visit.
- `vex_waitlist_joined` counts a new row after the waitlist insert succeeds.
- `vex_buyer_invited` counts a WorkOS invitation sent and recorded after purchase verification.
- `vex_screen_view` records an app route template and surface. `vex_app_action` records a named app
  control on that route.
- `vex_feature_used` counts completed bot, project, room, and routine creation or template installation.
- `vex_signed_in` counts a browser session issued or a desktop ticket redeemed. A verified email
  links its waitlist ID to its account ID. Both IDs are keyed hashes computed inside Vex.
- `vex_turn_closed` records outcome and duration. Use outcome `done` for activation and weekly
  return cohorts. A retried closure uses the same event ID.

For activation, use waitlist signup or buyer invitation, then sign-in and a completed turn.
The site's short-lived first-party session cookie links a site visit to web sign-in or the verified
buyer invite when the visitor returns from checkout in the same browser. The cookie name and value
carry no account data. PostHog receives event time, pseudonymous IDs and the named event properties.
The recorder masks text, inputs and element attributes. It blocks media and embedded content and
omits console, network and canvas capture. Use the production token only on the production Workers. Keep the identity
secret stable so new events match existing events. The Workers log delivery failures and send events
after the owning operation.

## What one turn costs on D1

Local D1 row counts for `claimTurn` and `addTokens` on an account with no custom cap, measured on
2026-11-19 against a local D1 database running the deployed engine:

| Operation      | First turn in a month, read/write | Later turns, read/write |
| -------------- | --------------------------------- | ----------------------- |
| Turn admission | 2 / 2                             | 3 / 1                   |
| Token update   | 1 / 1                             | 1 / 1                   |

Admission inserts the monthly row once. Later updates leave its indexed columns alone.
Session, role and account checks add reads depending on the request and cache state.

[D1](https://developers.cloudflare.com/d1/platform/pricing/) charges per row, not per byte: 25 billion rows read and 50 million rows written are included each
month on Workers Paid, then $0.001 per million reads and $1.00 per million writes. The estimate
below uses 8 reads and 3 writes per turn, assuming one token update, 30 turns a day per account,
and the full shared allowance available:

| Accounts | Turns / month | Rows read / month | Rows written / month | D1 cost / month |
| -------- | ------------- | ----------------- | -------------------- | --------------- |
| 40       | 36,000        | 288,000           | 108,000              | $0.00           |
| 400      | 360,000       | 2,880,000         | 1,080,000            | $0.00           |
| 4,000    | 3,600,000     | 28,800,000        | 10,800,000           | $0.00           |

At that rate the estimate reaches the write allowance around 16 million turns a month. Other
databases on the same Cloudflare account also use that allowance.
