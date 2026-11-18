import { describe, expect, test } from "bun:test"

import {
  costDecision,
  STARTUP_GRACE_MS,
  type BoxAction,
  type BoxWork,
  type CostFacts,
  type RateCard,
} from "./cost"
import { boxSpec, idlePolicy } from "./spec"

const ORBLE: RateCard = { runningPerHour: 0.015, suspendedPerHour: 0, storagePerGbMonth: 0.05 }
const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Case {
  name: string
  facts: CostFacts
  action: BoxAction
}

const CASES: Case[] = [
  {
    name: "a box inside its startup grace is left alone",
    facts: {
      boxClass: "batch",
      ageMs: 30_000,
      idleMs: 30_000,
      work: "finished",
      card: ORBLE,
    },
    action: "keep-running",
  },
  {
    name: "a box used a minute ago keeps running",
    facts: {
      boxClass: "interactive",
      ageMs: HOUR,
      idleMs: MINUTE,
      work: "finished",
      card: ORBLE,
    },
    action: "keep-running",
  },
  {
    name: "an interactive box idle for its whole suspend window is suspended",
    facts: {
      boxClass: "interactive",
      ageMs: HOUR,
      idleMs: 10 * MINUTE,
      work: "finished",
      card: ORBLE,
    },
    action: "suspend",
  },
  {
    name: "an interactive box is never destroyed, however long it sits",
    facts: {
      boxClass: "interactive",
      ageMs: 30 * 24 * HOUR,
      idleMs: 30 * 24 * HOUR,
      work: "finished",
      card: ORBLE,
    },
    action: "suspend",
  },
  {
    name: "a batch box idle for two minutes is suspended",
    facts: { boxClass: "batch", ageMs: HOUR, idleMs: 2 * MINUTE, work: "finished", card: ORBLE },
    action: "suspend",
  },
  {
    name: "a finished batch box idle for an hour is destroyed",
    facts: { boxClass: "batch", ageMs: 2 * HOUR, idleMs: HOUR, work: "finished", card: ORBLE },
    action: "destroy",
  },
  {
    name: "a batch box with a job past the destroy window keeps running",
    facts: { boxClass: "batch", ageMs: 5 * HOUR, idleMs: 4 * HOUR, work: "running", card: ORBLE },
    action: "keep-running",
  },
  {
    name: "a batch box nobody reports work for keeps running past the destroy window",
    facts: { boxClass: "batch", ageMs: 5 * HOUR, idleMs: 4 * HOUR, work: "untracked", card: ORBLE },
    action: "keep-running",
  },
  {
    name: "a batch box whose work is unreported is not suspended either",
    facts: { boxClass: "batch", ageMs: HOUR, idleMs: 30 * MINUTE, work: "untracked", card: ORBLE },
    action: "keep-running",
  },
  {
    name: "a service box idle for half an hour is suspended",
    facts: { boxClass: "service", ageMs: HOUR, idleMs: 30 * MINUTE, work: "finished", card: ORBLE },
    action: "suspend",
  },
  {
    name: "a finished service box idle for a day is destroyed",
    facts: {
      boxClass: "service",
      ageMs: 2 * 24 * HOUR,
      idleMs: 24 * HOUR,
      work: "finished",
      card: ORBLE,
    },
    action: "destroy",
  },
  {
    name: "a provider that bills a suspended box the running rate keeps it running",
    facts: {
      boxClass: "interactive",
      ageMs: HOUR,
      idleMs: HOUR,
      work: "finished",
      card: { runningPerHour: 0.03, suspendedPerHour: 0.03, storagePerGbMonth: 0.05 },
    },
    action: "keep-running",
  },
  {
    name: "an unpublished suspended rate keeps the box running",
    facts: {
      boxClass: "interactive",
      ageMs: HOUR,
      idleMs: HOUR,
      work: "finished",
      card: { runningPerHour: 0.017, suspendedPerHour: null, storagePerGbMonth: 0 },
    },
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

  test("only a finished job allows a destroy, whatever the idle time", () => {
    const works: BoxWork[] = ["running", "untracked", "finished"]
    const decided = works.map((work) =>
      costDecision({ boxClass: "batch", ageMs: 9 * HOUR, idleMs: 8 * HOUR, work, card: ORBLE }),
    )

    expect(decided.map((decision) => decision.action)).toEqual([
      "keep-running",
      "keep-running",
      "destroy",
    ])
  })

  test("a suspend names what it saves per hour", () => {
    const decision = costDecision({
      boxClass: "interactive",
      ageMs: HOUR,
      idleMs: HOUR,
      work: "finished",
      card: ORBLE,
    })

    expect(decision.reason).toContain("$0.015/h")
  })

  test("a destroy names the window it passed", () => {
    const decision = costDecision({
      boxClass: "batch",
      ageMs: 2 * HOUR,
      idleMs: HOUR,
      work: "finished",
      card: ORBLE,
    })

    expect(decision.reason).toContain("60 min")
  })

  test("the grace ends exactly at its constant", () => {
    const facts = {
      boxClass: "batch" as const,
      ageMs: 0,
      idleMs: HOUR,
      work: "finished" as const,
      card: ORBLE,
    }

    expect(costDecision({ ...facts, ageMs: STARTUP_GRACE_MS - 1 }).action).toBe("keep-running")
    expect(costDecision({ ...facts, ageMs: STARTUP_GRACE_MS }).action).toBe("destroy")
  })
})

test("each class gets its own size and idle policy", () => {
  expect(boxSpec("batch", "image").size).toEqual({ cpu: 4, memoryGb: 8, diskGb: 40 })
  expect(idlePolicy("batch").destroyAfterMs).toBe(HOUR)
  expect(idlePolicy("interactive").destroyAfterMs).toBeNull()
})
