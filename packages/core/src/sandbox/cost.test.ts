import { describe, expect, test } from "bun:test"

import {
  costDecision,
  STARTUP_GRACE_MS,
  type BoxAction,
  type CostFacts,
  type RateCard,
} from "./cost"
import type { BoxState } from "./spec"
import { boxSpec, idlePolicy } from "./spec"

const ORBLE: RateCard = { runningPerHour: 0.015, suspendedPerHour: 0, storagePerGbMonth: 0.05 }
const INSTABOX: RateCard = {
  runningPerHour: 0.017,
  suspendedPerHour: null,
  storagePerGbMonth: null,
}
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = 1_000 * HOUR

function base(over: Partial<CostFacts>): CostFacts {
  return {
    boxClass: "interactive",
    nowMs: NOW,
    createdAtMs: NOW - 2 * HOUR,
    lease: null,
    finishedAtMs: NOW - MINUTE,
    state: "running",
    diskGb: 20,
    card: ORBLE,
    ...over,
  }
}

interface Case {
  name: string
  facts: CostFacts
  action: BoxAction
}

const CASES: Case[] = [
  {
    name: "a box inside its startup grace is left alone",
    facts: base({ boxClass: "batch", createdAtMs: NOW - 30_000, finishedAtMs: NOW - 30_000 }),
    action: "keep-running",
  },
  {
    name: "a box quiet for a minute keeps running",
    facts: base({}),
    action: "keep-running",
  },
  {
    name: "an interactive box quiet past its suspend window is suspended",
    facts: base({ finishedAtMs: NOW - 10 * MINUTE }),
    action: "suspend",
  },
  {
    name: "an interactive box is never destroyed, however long it sits",
    facts: base({ createdAtMs: NOW - 30 * DAY, finishedAtMs: NOW - 30 * DAY }),
    action: "suspend",
  },
  {
    name: "a batch box quiet past its suspend window is suspended",
    facts: base({ boxClass: "batch", finishedAtMs: NOW - 2 * MINUTE }),
    action: "suspend",
  },
  {
    name: "a batch box quiet past its destroy window and suspended is destroyed",
    facts: base({ boxClass: "batch", finishedAtMs: NOW - 2 * HOUR, state: "suspended" }),
    action: "destroy",
  },
  {
    name: "a batch box past its destroy window but still running is suspended first",
    facts: base({ boxClass: "batch", finishedAtMs: NOW - 2 * HOUR, state: "running" }),
    action: "suspend",
  },
  {
    name: "a job holding a lease keeps the box running",
    facts: base({
      boxClass: "batch",
      lease: { sinceMs: NOW - 30 * MINUTE, untilMs: NOW + 30 * MINUTE },
      finishedAtMs: NOW - 4 * HOUR,
    }),
    action: "keep-running",
  },
  {
    name: "a lease whose job has no exit after it began keeps the box running",
    facts: base({
      boxClass: "batch",
      lease: { sinceMs: NOW - 30 * MINUTE, untilMs: NOW - 5 * MINUTE },
      finishedAtMs: NOW - 2 * HOUR,
    }),
    action: "keep-running",
  },
  {
    name: "a box whose last use was never reported is suspended, never destroyed",
    facts: base({ boxClass: "batch", createdAtMs: NOW - 5 * MINUTE, finishedAtMs: 0 }),
    action: "suspend",
  },
  {
    name: "a service box quiet for half an hour is suspended",
    facts: base({ boxClass: "service", finishedAtMs: NOW - 30 * MINUTE }),
    action: "suspend",
  },
  {
    name: "a service box quiet for a day and suspended is destroyed",
    facts: base({
      boxClass: "service",
      createdAtMs: NOW - 2 * DAY,
      finishedAtMs: NOW - DAY,
      state: "suspended",
    }),
    action: "destroy",
  },
  {
    name: "a provider with no published suspended rate never reaches a destroy",
    facts: base({
      boxClass: "batch",
      finishedAtMs: NOW - 4 * HOUR,
      state: "running",
      card: INSTABOX,
    }),
    action: "keep-running",
  },
  {
    name: "no rate card at all proves nothing",
    facts: base({ boxClass: "batch", finishedAtMs: NOW - 4 * HOUR, card: null }),
    action: "keep-running",
  },
  {
    name: "a provider that bills a suspended box the running rate keeps it running",
    facts: base({
      finishedAtMs: NOW - 30 * MINUTE,
      card: { runningPerHour: 0.03, suspendedPerHour: 0.03, storagePerGbMonth: 0.05 },
    }),
    action: "keep-running",
  },
  {
    name: "a box the provider no longer has is left alone",
    facts: base({ state: "gone" }),
    action: "keep-running",
  },
]

describe("costDecision", () => {
  for (const item of CASES) {
    test(item.name, () => {
      expect(costDecision(item.facts).action).toBe(item.action)
    })
  }

  test("every decision explains itself", () => {
    for (const item of CASES) expect(costDecision(item.facts).reason.length).toBeGreaterThan(20)
  })

  test("a destroy needs the box already observed suspended", () => {
    const states: BoxState[] = ["starting", "running", "suspended"]
    const decided = states.map((state) =>
      costDecision(base({ boxClass: "batch", finishedAtMs: NOW - 2 * HOUR, state })),
    )

    expect(decided.map((decision) => decision.action)).toEqual(["suspend", "suspend", "destroy"])
  })

  test("a job exit counts when it is newer than the lease began, not when it is newer than it ends", () => {
    const exit = NOW - 2 * HOUR
    const decided = [
      base({ boxClass: "batch", finishedAtMs: exit }),
      base({
        boxClass: "batch",
        finishedAtMs: exit,
        lease: { sinceMs: NOW - 3 * HOUR, untilMs: exit },
      }),
      base({
        boxClass: "batch",
        finishedAtMs: exit,
        lease: { sinceMs: NOW - HOUR, untilMs: NOW - 30 * MINUTE },
      }),
      base({
        boxClass: "batch",
        finishedAtMs: exit,
        lease: { sinceMs: NOW - 3 * HOUR, untilMs: NOW + HOUR },
      }),
    ].map((facts) => costDecision(facts).action)

    expect(decided).toEqual(["suspend", "suspend", "keep-running", "keep-running"])
  })

  test("a job that finishes inside its own lease is reclaimed on schedule", () => {
    const finished = base({
      boxClass: "batch",
      lease: { sinceMs: NOW - 2 * HOUR, untilMs: NOW - 30 * MINUTE },
      finishedAtMs: NOW - 90 * MINUTE,
    })

    expect(costDecision(finished).action).toBe("suspend")
    expect(costDecision({ ...finished, state: "suspended" }).action).toBe("destroy")
  })

  test("a suspend names what it saves per hour", () => {
    const decision = costDecision(base({ finishedAtMs: NOW - HOUR }))

    expect(decision.reason).toContain("$0.015/h")
  })

  test("a destroy names the window and the storage it stops", () => {
    const decision = costDecision(
      base({ boxClass: "batch", finishedAtMs: NOW - 2 * HOUR, state: "suspended" }),
    )

    expect(decision.reason).toContain("60 min")
    expect(decision.reason).toContain("$1.00/mo")
  })

  test("the grace ends exactly at its constant", () => {
    const facts = base({ boxClass: "batch", finishedAtMs: NOW - HOUR, state: "suspended" })
    const inside = costDecision({ ...facts, createdAtMs: NOW - (STARTUP_GRACE_MS - 1) })
    const outside = costDecision({ ...facts, createdAtMs: NOW - STARTUP_GRACE_MS })

    expect(inside.reason).toContain("startup grace")
    expect(outside.reason).not.toContain("startup grace")
  })

  test("quiet time never runs past the box's own age", () => {
    const decision = costDecision(
      base({ boxClass: "batch", createdAtMs: NOW - 5 * MINUTE, finishedAtMs: 0 }),
    )

    expect(decision.action).toBe("suspend")
    expect(decision.reason).toContain("5 min")
  })
})

test("each class gets its own size and idle policy", () => {
  expect(boxSpec("batch", "image").size).toEqual({ cpu: 4, memoryGb: 8, diskGb: 40 })
  expect(idlePolicy("batch").destroyAfterMs).toBe(HOUR)
  expect(idlePolicy("interactive").destroyAfterMs).toBeNull()
})
