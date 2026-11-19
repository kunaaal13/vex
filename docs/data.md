# Where Vex's data lives

D1 owns accounts, billing, and turn admission. Each bot's own Durable Object holds its turn history.
The optional PlanetScale ledger holds a derived row per closed execution turn for reports across
accounts. It is off until `ANALYTICS_DATABASE_URL` is set.

Costs and speeds below were measured on 2026-11-19 against a real PlanetScale database
(`vex-analytics`, Postgres PS-10 arm, single node, `aws-ap-south-1`) and a local D1 database running the deployed
engine. Prices are from the [D1 pricing page](https://developers.cloudflare.com/d1/platform/pricing/)
and PlanetScale's live price catalog (`SELECT … FROM planetscale_prices`, the connection string on
[their pricing page](https://planetscale.com/pricing)).

## What lives where

| Store                | What                                                                                                                                             | Why it is there                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1 `vex-core`        | `user`, `workos_sessions`, `workos_revocations`, `welcome_attempts`, `whop_buyers`, `user_roles`, `user_limits`, `usage_months`, `bot_templates` | Every request reads some of it before it does anything: the session, the role, whether the account is off, how many turns it has left. `claimTurn` is a conditional insert that bills a turn only if a cap allows it, which needs one database deciding, not two. |
| BotAgent (per bot)   | Threads, turns, the event log and its projections, permission audits, consents, routines, webhooks                                               | Owned by the bot, written inside the turn's transaction, free per row, and consistent with the events they describe. Turning a chat over is one object.                                                                                                           |
| UserHub (per user)   | Bots, rooms, projects, skills, memory, standing permissions, commitments, notifications, desk                                                    | Same reason: per-account state that the user's own requests mutate together.                                                                                                                                                                                      |
| RoomAgent (per room) | Room messages and client-id deduplication                                                                                                        | Room-scoped, small, and read while the room is open.                                                                                                                                                                                                              |
| R2 `vex-blobs`       | Attachment bytes, conversion data, bot files                                                                                                     | The blob store holds file contents.                                                                                                                                                                                                                               |
| OAUTH_KV             | MCP connector callback routing                                                                                                                   | The callback uses the server ID to find its UserHub.                                                                                                                                                                                                              |
| PlanetScale          | `turn_ledger`: one row per closed execution turn, with account, bot, thread, turn, start and end times, and reported token counts                | The instance activity report. Each bot's turns live in its own Durable Object.                                                                                                                                                                                    |

Nothing else moved, and nothing on the request path was moved. Identity, limits, monthly usage and
templates stay in D1 exactly as they were; a deployment with no analytics URL set behaves as it did
before this change, and the report endpoint answers that it is not configured.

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
  duration of each visible interval when the page becomes hidden. A page hide also ends the interval.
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

## The boundary

The server's analytics module owns the ledger's SQL and database connection:

- `recordTurnFromLog` sends a snapshot in `waitUntil` after BotAgent closes a turn. It sums the
  usage events stored for that turn. CLI turns that report no usage have zero reported tokens.
  The report counts closed execution attempts, including failures and interruptions. Copies of
  earlier turns in a chat branch do not count again. Ledger failures are logged without database
  error text. D1 still records monthly usage and applies spending caps.
- `analyticsStore(env)` — null when `ANALYTICS_DATABASE_URL` is unset, which is the normal state.

`@vex/server/analytics/activity` turns the ledger into one report, `instanceActivity(env, { days,
now })`, in a single query. The Worker exposes it as `GET /api/v1/instance-activity?days=14`, owner
and admins only. No call site imports SQL, a driver or a hostname.

The ledger key combines the account, bot ID, turn ID and start time. SQLite can reuse a deleted
bot's ID, and its replacement starts numbering turns at 1. Repeating the snapshot for a closed turn
leaves its row intact.

The report carries `dropped` beside the days: how many ledger writes the isolate answering this
report has seen refused since it started, with `reason` naming them when it is non-zero. It is not
a health check for the ledger. Turns are recorded in each bot's own Durable Object, so the refusals
happen in whichever isolate wrote, and the isolate that happens to answer the report usually saw
none: a role whose grants refuse inserts, or any other broken write, is logged by the writing
Durable Object and reads on the report as an ordinary empty window with `dropped` at 0. The log line
is the only reliable signal, and a non-zero count only proves that the answering isolate also saw
refusals. Read an empty report beside the logs, never as proof the instance is idle.

The transport is [PlanetScale Postgres over HTTP](https://planetscale.com/docs/postgres/connecting/neon-serverless-driver)
with the Neon serverless driver and `neonConfig.fetchEndpoint = https://<host>/sql`: one POST per
query, no connection to pool, which is what a Worker needs. `src/analytics/workerd.test.ts` is the
gate for that claim: it bundles the driver into a module with the deployed `nodejs_compat` and
`global_fetch_strictly_public` flags and checks closed API and CLI snapshots and the report read
over `/sql` against a stand-in that answers PlanetScale's JSON. It
runs on every `bun test` and needs no branch and no secret; it fails rather than skipping. PlanetScale's `@planetscale/database`
HTTP driver is Vitess only; the Vitess cluster floor is $25/month in this region, so the Postgres
engine is also the cheaper of the two.

## What one turn costs on D1

Local D1 row counts for `claimTurn` and `addTokens` on an account with no custom cap:

| Operation      | First turn in a month, read/write | Later turns, read/write |
| -------------- | --------------------------------- | ----------------------- |
| Turn admission | 2 / 2                             | 3 / 1                   |
| Token update   | 1 / 1                             | 1 / 1                   |

Admission inserts the monthly row once. Later updates leave its indexed columns alone.
Session, role and account checks add reads depending on the request and cache state.

D1 charges per row, not per byte: 25 billion rows read and 50 million rows written are included each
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

The ledger is the only table that grows without bound, so it is the one where the two stores can be
compared honestly:

| Accounts | Ledger rows written / month | Same table on D1 | On PlanetScale |
| -------- | --------------------------- | ---------------- | -------------- |
| 40       | 36,000 (5 MiB)              | $0.14            | $8.00          |
| 400      | 360,000 (54 MiB)            | $1.44            | $8.00          |
| 4,000    | 3.6M (536 MiB)              | $14.40           | $8.00          |

The D1 column is the marginal cost of those writes at $1 per million, and an insert costs four rows,
not two: the table row plus the composite primary key and the two secondary indexes
(`turn_ledger_settled` and `turn_ledger_user_settled`), all of which every insert writes.
`bench-analytics.ts` reads `meta.rows_written` rather than assuming, and measures 4.0 rows per turn.
The request path's table above bills $0.00 because its rows sit inside the 50 million written rows
the plan includes; the ledger's column is the price those rows reach once the same shared allowance
is spent.

The benchmark used a $8/month PS-10 arm single node in Mumbai, with 10 GiB of storage and
10 GB of egress included. The original schema used about 156 bytes per row with both indexes.
At 4,000 accounts that is about nineteen months of data. The current key also stores the turn
start time, so measure storage before using that estimate for capacity planning.

The crossover on writes alone is about 2 million turns a month: at four D1 rows per turn and $1 per
million, that is where the ledger's own write cost reaches the $8 the cluster costs. Below it D1 is
cheaper, and inside the plan's included rows it bills nothing at all for this table, so the $8 buys
isolation rather than a saving — which is where this product is today.

## What the benchmark says

`bun packages/server/scripts/bench-analytics.ts 360000` writes one synthetic turn per row over 30
days and runs the report's own aggregate on both stores. D1's numbers come from a local D1 database
inside workerd, which is the engine the deployed D1 runs and reports the same `rows_read` Cloudflare
bills; the PlanetScale leg runs against the real branch.

| Turns in the window | D1 report query | D1 rows read (billed) | D1 cost per report | PlanetScale report query | PlanetScale append per turn |
| ------------------- | --------------- | --------------------- | ------------------ | ------------------------ | --------------------------- |
| 60,000              | 130 ms          | 120,000               | $0.00012           | 328 ms                   | 42 ms                       |
| 360,000             | 331 ms          | 720,000               | $0.00072           | 1,536 ms                 | 50 ms                       |

The same 360,000 turns that cost $1.44 to write to D1 cost $8 of compute on PlanetScale, and the
report scanning them is 4.6× slower there: 331 ms against 1,536 ms in the table above, a sequential
scan in SQLite against an aggregate on the PS-10 cluster. D1 counts two rows read per ledger row
(index plus table), which is the number in the bill.

The "before" for this workload is not a slower query, it is no query: turns are inside each bot's
Durable Object, and one Durable Object RPC round trip measured 4.2 ms median in workerd. Forty
accounts with three bots each is 120 round trips — half a second of sequential RPC before any
aggregation, which the Worker would then have to do in JavaScript — and 400 accounts is 1,200, past
what one request can comfortably fan out. That is the whole reason the ledger exists.

One more measurement matters, because it is D1's real structural limit: a single D1 database runs
one query at a time. The median of 40 small reads showed little change beside one scan, but most
reads ran after the scan. The benchmark also reports the longest small read to show the effect of
waiting for the scan. With PlanetScale, the scan runs on separate compute.

**So the honest conclusion is not "PlanetScale is faster". It is that D1 wins on both price and
latency at today's volume, and PlanetScale wins on the axes D1 has no knob for: history that outgrows
10 GB, scans that outgrow one core, and keeping an unbounded append-only table out of the database
that caps spend.** Hence:

- D1 keeps every workload that exists today. Nothing was moved out of it.
- The ledger is **off by default** (`ANALYTICS_DATABASE_URL` unset). A provisioned PlanetScale
  cluster continues to incur compute charges while the ledger is off.
- Enable it when the instance needs the report and a separate database for its scans. A report
  that scans a million D1 rows costs $0.001 after the included allowance. The PlanetScale cost
  comparison depends on write volume and the shared D1 allowance.

If the report is wanted sooner and $8 is unwelcome, the same table belongs in D1 behind the same
boundary; the measurement above says it would be cheaper and faster until the crossover. That swap
touches `analytics/store.ts` and nothing else.

## Operating it

The database exists: `vex-analytics`, Postgres, `aws-ap-south-1`, one branch `main` with
`turn_ledger` in it. Apply [the schema migrations](../packages/server/analytics/migrations)
with the migration role's direct Postgres connection (port 5432):

```sh
ANALYTICS_MIGRATION_DATABASE_URL=postgresql://… bun scripts/analytics-migrate.ts
```

Give the Worker a separate [Postgres role](https://planetscale.com/docs/postgres/connecting/roles)
with access to this table. Use `psql` on that branch as the migration role:

```sql
CREATE ROLE vex_analytics_app LOGIN;
\password vex_analytics_app
GRANT USAGE ON SCHEMA public TO vex_analytics_app;
GRANT SELECT, INSERT ON public.turn_ledger TO vex_analytics_app;
```

Use `vex_analytics_app.<branch_id>` as the connection username and set the URL in the
`ANALYTICS_DATABASE_URL` Worker secret. A role with only `SELECT` can serve reports while every
turn write fails. The writing BotAgent logs those failures.

`bun test src/analytics` in `packages/server` checks the HTTP transport inside workerd without a
database. Set `ANALYTICS_TEST_DATABASE_URL` to a disposable PlanetScale branch to run the database
integration tests or the PlanetScale part of the benchmark. Both write and delete only synthetic
accounts scoped to that run. PlanetScale bills each branch as its own cluster.

## What is not done

- **No desktop surface.** The report's only consumer is `GET /api/v1/instance-activity`; the People
  page still shows this month's turns from D1. Wiring a chart is a UI change, and it was left out
  rather than shipped untested.
- **No daily rollup.** The report scans the whole window every time. At 360,000 turns that is 1.5 s on
  PS-10, which is the practical ceiling for a request: past roughly a million turns a month the report
  needs a `turn_ledger_day` rollup written with the ledger, or a larger cluster (PS-20 arm is $11 a
  month in this region). The cluster is a knob D1 does not have; a PS-5 arm cluster is $5 but has a
  sixteenth of a vCPU, so the measured PS-10 is the one kept.
- **No backfill.** Turns that happened before the URL is set are not in the ledger, and the report
  starts from the first recorded turn.
- **No retention.** `turn_ledger` keeps each closed turn. For a bounded history, add a daily
  rollup and delete old rows. For a full history, size the cluster for the expected volume.
- **No second writer.** Only `recordTurn` writes the ledger. Nothing reads it to make a product
  decision — caps and the People page stay on D1's `usage_months`, so the ledger being down or empty
  cannot spend or refuse a turn.
- **Not deployed.** Setting the secret is the owner's call; until then the deployed app runs with the
  ledger off, which is also the state the tests assert.
