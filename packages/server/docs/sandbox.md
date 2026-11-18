# @vex/sandbox

One interface for a sandbox box, whichever provider runs it, and the policy that decides when an idle box stops billing. Pure spec and cost logic live in `@vex/core`; the three adapters talk to each provider's HTTP API from `@vex/server`.

| Import                                   | Contents                                                                                                                                                                        | Kind      |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `@vex/core/sandbox/spec`                 | `BoxSpec`, `BoxSize`, `IdlePolicy`, `BoxClass` (`interactive`, `batch`, `service`), `boxSpec(boxClass, image)`, `idlePolicy(boxClass)`                                          | pure      |
| `@vex/core/sandbox/provider`             | `SandboxProvider` (`create`, `resume`, `suspend`, `destroy`, `status`), `BoxStatus`, `BoxState`, `ProviderInfo`                                                                 | pure      |
| `@vex/core/sandbox/cost`                 | `costDecision({ boxClass, ageMs, idleMs, card })` (one of keep-running, suspend, destroy, with the reason), `RateCard`, `CostDecision`, `BoxAction`, `STARTUP_GRACE_MS` (2 min) | pure      |
| `@vex/server/sandbox/providers/orble`    | `orbleProvider({ token, base? })`, `ORBLE_INFO`                                                                                                                                 | effectful |
| `@vex/server/sandbox/providers/instabox` | `instaboxProvider({ token, base? })`, `INSTABOX_INFO`                                                                                                                           | effectful |
| `@vex/server/sandbox/providers/boat`     | `boatProvider({ token, base? })`, `BOAT_INFO` (unverified)                                                                                                                      | effectful |

## Choosing a provider per workload class

A box these days runs on one of three providers. The split is by how much of its life it is awake, because per-second billing is worth little on a box that is always on and worth everything on a box that is idle most of the day.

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

| Condition                                        | Decision                    |
| ------------------------------------------------ | --------------------------- |
| box younger than 2 minutes                       | keep-running, startup grace |
| `work` is `running`                              | keep-running                |
| `work` is `untracked`                            | keep-running                |
| idle past the class destroy window               | destroy                     |
| idle inside the class suspend window             | keep-running                |
| suspended rate unpublished, or not below running | keep-running                |
| anything else idle                               | suspend                     |

`work` is the caller's report on the box, and only `finished` is a positive signal that nothing is running. A caller that starts a long job reports `running` for its duration; a caller that cannot tell reports `untracked`. Both keep the box running, so a job is never ended by silence, and a destroy needs the caller to say the work is over.

Three consequences of the table are worth naming:

- InstaBox does not publish what a paused machine bills, so `INSTABOX_INFO.card.suspendedPerHour` is null and the policy keeps an idle InstaBox box running with a reason saying so. Nothing suspends on a guess. Until the rate is published, an InstaBox box that goes idle is reclaimed by its destroy window rather than suspended.
- `idleMs` is the caller's last use, not CPU. It never decides alone: it only moves a box whose work is known to be finished, so an unreported job costs a running box rather than its work.

## What a suspended box preserves

Suspension keeps the disk and the image, so the next `resume` boots the same machine from what it had written. It does not keep memory: processes stop, open connections drop, and a job interrupted by suspension has to be restarted. The endpoint may change on resume, so `status` is the only source of a usable address, and a box that is starting or suspended answers with no endpoint.

On Orble a suspended box costs nothing to compute and keeps billing $0.05 per GiB-month of disk, which is $1.00 a month for a 20 GiB box. Destroying it is the only way to stop that charge, and it is irreversible: a destroyed box is created again from scratch.

## Not built here

Live provisioning against real accounts, runner install, billing and metering, and token budgets are separate issues. This layer proves the contract, the policy and the wire shapes against fake servers; no adapter has been exercised against a live account.
