# @vex/sandbox

One interface for a sandbox box, whichever provider runs it, and the policy that decides when a box stops billing. Pure spec and cost logic live in `@vex/core`; the three adapters talk to each provider's HTTP API from `@vex/server`.

| Import                                   | Contents                                                                                                                                                         | Kind      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@vex/core/sandbox/spec`                 | `BoxSpec`, `BoxSize`, `IdlePolicy`, `BoxClass` (`interactive`, `batch`, `service`), `BoxState`, `boxSpec(boxClass, image)`, `idlePolicy(boxClass)`               | pure      |
| `@vex/core/sandbox/provider`             | `SandboxProvider` (`create(spec, idempotencyKey)`, `resume`, `suspend`, `destroy`, `status`), `BoxStatus`, `ProviderInfo`                                        | pure      |
| `@vex/core/sandbox/cost`                 | `costDecision(facts)` (one of keep-running, suspend, destroy, with the reason), `RateCard`, `CostFacts`, `CostDecision`, `BoxAction`, `STARTUP_GRACE_MS` (2 min) | pure      |
| `@vex/server/sandbox/providers/orble`    | `orbleProvider({ token, base?, timeoutMs? })`, `ORBLE_INFO`                                                                                                      | effectful |
| `@vex/server/sandbox/providers/instabox` | `instaboxProvider({ token, base?, timeoutMs? })`, `INSTABOX_INFO`                                                                                                | effectful |
| `@vex/server/sandbox/providers/boat`     | `boatProvider({ token, base?, timeoutMs? })`, `BOAT_INFO` (unverified)                                                                                           | effectful |

## Choosing a provider per workload class

The split is by how much of its life the box is awake, because per-second billing is worth little on a box that is always on and worth everything on a box that is idle most of the day.

| Class         | Size                  | Idle window                         | Provider | Why                                                                                                                                             |
| ------------- | --------------------- | ----------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `interactive` | 2 vCPU, 4 GiB, 20 GiB | suspend at 10 min, never destroyed  | Orble    | Mostly idle. Per-second billing plus a $0 suspended box means the bill follows the minutes actually used, near $3 a month at 20% awake.         |
| `batch`       | 4 vCPU, 8 GiB, 40 GiB | suspend at 2 min, destroy at 60 min | Orble    | Short and bursty: a six-minute job bills 0.1 hours, and sizes past 8 vCPU / 16 GiB exist only on Orble (L at $0.06 an hour).                    |
| `service`     | 2 vCPU, 4 GiB, 20 GiB | suspend at 30 min, destroy at 24 h  | InstaBox | Awake most of the time, so per-second billing buys nothing. One 2 vCPU machine at 100% awake is $12.41 of the $20 in credits the plan includes. |

Boat is never chosen automatically: its pricing page is gone, so `BOAT_INFO.card` is null and its adapter is marked unverified. Its wire shape is our reading of its API and has never answered a live call.

## Rate card

Prices are per hour of running, per hour suspended, and per GiB-month of disk, as each provider publishes them.

| Provider                             | Running       | Suspended     | Storage             | Verified |
| ------------------------------------ | ------------- | ------------- | ------------------- | -------- |
| Orble S (2 vCPU / 4 GiB)             | $0.015        | $0            | $0.05 per GiB-month | yes      |
| Orble M / L                          | $0.03 / $0.06 | $0            | $0.05 per GiB-month | yes      |
| InstaBox (2 vCPU / 4 GiB, to 8 / 16) | $0.017        | not published | included to 200 GiB | yes      |
| Boat                                 | unknown       | unknown       | unknown             | no       |

One box for a month of 730 hours, storage included:

| Provider                | 20% awake | 50% awake | 100% awake |
| ----------------------- | --------- | --------- | ---------- |
| Orble S, 20 GiB of disk | $3.19     | $6.48     | $11.95     |
| InstaBox, plan included | $20.00    | $20.00    | $20.00     |

The Orble column is 146, 365 or 730 hours at $0.015 plus $1.00 of storage, which bills whether the box runs or not. InstaBox charges the $20 plan whether or not the box runs, and the busiest case uses $12.41 of its $20 of credits.

## When a box is suspended or destroyed

The policy is checked in this order and returns exactly one answer:

| Condition                                          | Decision                    |
| -------------------------------------------------- | --------------------------- |
| the box is gone                                    | keep-running                |
| box younger than 2 minutes                         | keep-running, startup grace |
| a job holds a lease that has not ended             | keep-running                |
| a lease lapsed with no job exit after it           | keep-running                |
| quiet past the class destroy window, box suspended | destroy                     |
| quiet inside the class suspend window              | keep-running                |
| no rate card, or no published suspended rate       | keep-running                |
| suspended rate is not below the running rate       | keep-running                |
| anything else quiet                                | suspend                     |

Quiet time is not a clock on the box. The caller leases the box for a job (`lease.sinceMs` to `lease.untilMs`) and records a job exit (`finishedAtMs`); the exit is compared against the lease start, so a job that finishes inside its own lease is the ordinary case and is reclaimed on schedule. An exit older than the newest lease began describes a job that is no longer the current one and is not trusted, which keeps the box running. Quiet time is measured from the exit, never further back than the box's own age, so a caller that reports a missing last use as zero cannot destroy a young box.

A destroy needs two positive facts: a job exit newer than the newest lease, and the box observed suspended. The second one is why an InstaBox box that goes quiet past its destroy window keeps running: InstaBox publishes no paused rate, so nothing proves the box can be suspended, so nothing proves it can be destroyed either. That is deliberate. A box that costs money is the cheap side of this mistake; a batch job killed mid-flight is the expensive side.

## What a suspended box preserves

Suspension keeps the disk and the image, so the next `resume` boots the same machine from what it had written. It does not keep memory: processes stop, open connections drop, and a job interrupted by suspension has to be restarted. The endpoint may change on resume, so `status` is the only source of a usable address, and a box that is starting or suspended answers with no endpoint. A provider's address is refused unless it is https and not a metadata service.

On Orble a suspended box costs nothing to compute and keeps billing $0.05 per GiB-month of disk, which is $1.00 a month for a 20 GiB box. Destroying it is the only way to stop that charge, and it is irreversible: a destroyed box is created again from scratch.

## Calls that have to converge

`create` takes an idempotency key and sends it as a header. A create that times out is repeated once with the same key, and a provider that already made a box for that key answers 409, which the adapter adopts as the box it asked for; a second timeout throws naming the key. `resume` and `suspend` read the box back and fail when it did not move, so a no-op cannot report a saving: `suspend` accepts a box that is already gone, and `resume` does not, because there is nothing to wake. `destroy` and `status` treat a box the provider no longer has as gone rather than as an error. Ids are encoded into their path segment, and a provider base is refused unless it is the provider's own host or a loopback fake server.

## Not built here

Live provisioning against real accounts, runner install, billing and metering, and token budgets are separate issues. This layer proves the contract, the policy and the wire shapes against fake servers; no adapter has been exercised against a live account.
