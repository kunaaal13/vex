import { expect, test } from "bun:test"

import type { ToolCallView } from "./tool-calls"
import { latestTurnOffers } from "./turn-offers"
import type { TurnTime } from "./turn-times"

const turn = (turnId: number, extra: Partial<TurnTime> = {}): TurnTime => ({
  turnId,
  startedAt: 0,
  endedAt: 10,
  lastSeq: 1,
  failed: false,
  ...extra,
})

const call = (turnId: number, name: string, extra: Partial<ToolCallView> = {}): ToolCallView => ({
  callId: `${turnId}-${name}`,
  threadId: 1,
  turnId,
  name,
  status: "ok",
  firstSeq: 0,
  input: "",
  output: null,
  files: [],
  view: null,
  blocks: null,
  replies: null,
  skill: null,
  reaction: null,
  roleChange: null,
  clipped: false,
  kind: null,
  diffs: [],
  startedAt: 0,
  endedAt: null,
  parentCallId: null,
  subagent: null,
  ...extra,
})

const skill = { name: "weekly-report", reason: "You ask for it every Monday" }

test("offers the newest finished turn's replies and skill suggestion", () => {
  const calls = [
    call(1, "suggest_replies", { replies: ["Older"] }),
    call(2, "web_fetch"),
    call(2, "suggest_replies", { replies: ["Send it", "Not yet"] }),
    call(2, "skill_suggest", { skill }),
  ]

  expect(latestTurnOffers([turn(1), turn(2)], calls)).toEqual({
    turnId: 2,
    replies: ["Send it", "Not yet"],
    skill,
  })
})

test("nothing under a running, failed or older turn, or without offers", () => {
  const calls = [call(1, "suggest_replies", { replies: ["Yes"] })]

  expect(latestTurnOffers([turn(1, { endedAt: null })], calls)).toBeNull()
  expect(latestTurnOffers([turn(1, { failed: true })], calls)).toBeNull()
  expect(latestTurnOffers([turn(1), turn(2)], calls)).toBeNull()
  expect(latestTurnOffers([turn(1)], [call(1, "web_fetch")])).toBeNull()
  expect(latestTurnOffers([], calls)).toBeNull()
})

test("no skill offer once the turn saved a skill, and failed calls offer nothing", () => {
  expect(
    latestTurnOffers(
      [turn(1)],
      [call(1, "skill_suggest", { skill }), call(1, "kriya__skill_save")],
    ),
  ).toBeNull()
  expect(
    latestTurnOffers(
      [turn(1)],
      [call(1, "suggest_replies", { replies: ["Yes"], status: "failed" })],
    ),
  ).toBeNull()
})
