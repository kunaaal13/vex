# Where Vex's data lives

Two stores exist because one of them can answer a question the other structurally cannot, not
because two databases are better than one. D1 owns everything the request path touches. PlanetScale
owns one derived table — finished turns — that no D1 query can reach, because each bot's turns live
in that bot's own Durable Object. The PlanetScale side is switched off until `ANALYTICS_DATABASE_URL`
is set, and the arithmetic below says when switching it on is worth $8 a month.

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
| R2 `vex-blobs`       | Attachment bytes, generated pages, bot files                                                                                                     | Bytes, not rows. D1 and PlanetScale both bill them badly.                                                                                                                                                                                                         |
| OAUTH_KV             | MCP OAuth grants, clients and state                                                                                                              | Short-lived keys with no query needs.                                                                                                                                                                                                                             |
| PlanetScale          | `turn_ledger`: one row per finished turn (account, bot, thread, turn, settled time, input and output tokens)                                     | The instance activity report. Turns are spread across every bot's Durable Object, so "turns per day across every account" has no query in D1 — the rows are not there.                                                                                            |

Nothing else moved, and nothing on the request path was moved. Identity, limits, monthly usage and
templates stay in D1 exactly as they were; a deployment with no analytics URL set behaves as it did
before this change, and the report endpoint answers that it is not configured.

## The boundary

`@vex/server/analytics/store` is the only thing that knows a second store exists:

- `recordTurn(env, turn)` — called from a bot's usage event, in `waitUntil`, next to the D1
  monthly counter. A failure never fails the turn: D1's `usage_months` is what caps spend, and the
  ledger is derived data. It is not silent either — the failure is logged by error class, never the
  message (the driver's can carry the branch host), and counted for the report.
- `analyticsStore(env)` — null when `ANALYTICS_DATABASE_URL` is unset, which is the normal state.

`@vex/server/analytics/activity` turns the ledger into one report, `instanceActivity(env, { days,
now })`, in a single query. The Worker exposes it as `GET /api/v1/instance-activity?days=14`, owner
and admins only. No call site imports SQL, a driver or a hostname.

A row is keyed on the account, the bot and the turn together. `bots.id` and `turns.id` are each a
primary key inside one account's own UserHub, so two people's first turns are both `(1, 1)`: keying
on the bot and the turn alone merged them into one row, froze `user_id` on whoever wrote first, and
added everyone else's tokens to that person's day. `0001_turn_ledger.sql` has shipped, so the key
moves in `0002_turn_ledger_account.sql`.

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
`global_fetch_strictly_public` flags, calls it from inside a Durable Object, and proves one append
and one report read round trip over `/sql` against a stand-in that answers PlanetScale's JSON. It
runs on every `bun test` and needs no branch and no secret; it fails rather than skipping. PlanetScale's `@planetscale/database`
HTTP driver is Vitess only; the Vitess cluster floor is $25/month in this region, so the Postgres
engine is also the cheaper of the two.

## What one turn costs on D1

Row operations counted from the code (`claimTurn` and `addTokens` in
`usage/monthly-turns.ts`, `isDisabled`, and the session and role reads each API request makes):

| Per turn       | Rows read | Rows written    |
| -------------- | --------- | --------------- |
| Turn admission | 2         | 2 (row + index) |
| Token update   | 1         | 2 (row + index) |
| Access checks  | ~1        | 0               |
| Session, role  | ~4        | 0               |
| **Total**      | **~8**    | **~3**          |

D1 charges per row, not per byte: 25 billion rows read and 50 million rows written are included each
month on Workers Paid, then $0.001 per million reads and $1.00 per million writes. At 30 turns a day
per account:

| Accounts | Turns / month | Rows read / month | Rows written / month | D1 cost / month |
| -------- | ------------- | ----------------- | -------------------- | --------------- |
| 40       | 36,000        | 288,000           | 108,000              | $0.00           |
| 400      | 360,000       | 2,880,000         | 1,080,000            | $0.00           |
| 4,000    | 3,600,000     | 28,800,000        | 10,800,000           | $0.00           |

The request path stays inside the included quotas until roughly 16 million turns a month — about
18,000 accounts at this pace — so D1 will not bill this product for years. That is also why moving a
request-path table to PlanetScale to "save money" would do the opposite: the cheapest D1 workload is
the one that costs nothing.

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

PlanetScale is $8 a month flat in every row — PS-10 arm, single node, in Mumbai, with 10 GiB of
storage and 10 GB of egress included and no per-query charge — and it does not move when traffic
doubles. A row costs 156 bytes on disk with both indexes, measured, so the included 10 GiB holds the
ledger at 4,000 accounts for about nineteen months before storage itself becomes a line.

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
one query at a time. Beside the 331 ms report, the request path's own read (a user's month) went from
2.9 ms to 3.2 ms median — small at this size, and it grows with the scan, because the requests are
queueing behind it. PlanetScale has its own CPU, so a report never queues a turn.

**So the honest conclusion is not "PlanetScale is faster". It is that D1 wins on both price and
latency at today's volume, and PlanetScale wins on the axes D1 has no knob for: history that outgrows
10 GB, scans that outgrow one core, and keeping an unbounded append-only table out of the database
that caps spend.** Hence:

- D1 keeps every workload that exists today. Nothing was moved out of it.
- The ledger exists in PlanetScale and is **off by default** (`ANALYTICS_DATABASE_URL` unset). While
  it is off it costs nothing and the report says so.
- Turn it on when the ledger is wanted before 2 million turns a month (paying $8 for isolation),
  or when a scan of it passes about a million rows a month (paying $8 instead of reading D1 rows
  that are also competing with the request path).

If the report is wanted sooner and $8 is unwelcome, the same table belongs in D1 behind the same
boundary; the measurement above says it would be cheaper and faster until the crossover. That swap
touches `analytics/store.ts` and nothing else.

## Operating it

The database exists: `vex-analytics`, Postgres, `aws-ap-south-1`, one branch `main` with
`turn_ledger` in it. Schema lives in
[`packages/server/analytics/migrations`](../packages/server/analytics/migrations) and is applied with:

```sh
ANALYTICS_DATABASE_URL=postgresql://… bun scripts/analytics-migrate.ts
```

The URL for a branch comes from a role created once per branch:

```sh
pscale role create vex-analytics <branch> <name> --inherited-roles postgres --format json
```

The role `vex-analytics-prod` (admin, `main`) exists for the deployed Worker. Rotate it with
`pscale role delete` and `pscale role create` before handing it over; the Worker needs it only as the
`ANALYTICS_DATABASE_URL` secret, never as a plaintext `vars` entry. Every Postgres branch is its own
billed cluster, so the `dev` branch used to test this migration was deleted once the schema was on
`main`; recreate one with `pscale branch create vex-analytics dev --from main` (it arrives with
`turn_ledger` already) when the next schema change needs a place to try, and delete it again after.

`bun test src/analytics` in `packages/server` covers the report and the seam with a fake store, the
HTTP transport inside workerd (no database needed), and against a real branch when
`ANALYTICS_DATABASE_URL` is set (those tests write into January 2001, where no real turn exists, and
delete what they wrote).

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
- **No retention.** `turn_ledger` is append-only and nothing trims it. At 4,000 accounts it fills the
  included 10 GiB in about nineteen months and keeps going, so the decision the storage line forces
  is a daily rollup plus a delete, or a cluster sized to hold the history that is wanted.
- **No second writer.** Only `recordTurn` writes the ledger. Nothing reads it to make a product
  decision — caps and the People page stay on D1's `usage_months`, so the ledger being down or empty
  cannot spend or refuse a turn.
- **Not deployed.** Setting the secret is the owner's call; until then the deployed app runs with the
  ledger off, which is also the state the tests assert.
