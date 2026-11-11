import { expect, test } from "bun:test"

import { skillOfferTurn } from "./skill-offer"
import type { ToolCallView } from "./tool-calls"
import type { TurnTime } from "./turn-times"

const turn = (turnId: number, extra: Partial<TurnTime> = {}): TurnTime => ({
  turnId,
  startedAt: 0,
  endedAt: 10,
  lastSeq: 1,
  failed: false,
  ...extra,
})

const calls = (turnId: number, names: string[]): ToolCallView[] =>
  names.map((name, index) => ({
    callId: `${turnId}-${index}`,
    threadId: 1,
    turnId,
    name,
    status: "ok",
    firstSeq: index,
    input: "",
    output: null,
    files: [],
    view: null,
    clipped: false,
  }))

test("offers under the newest finished turn with three or more tool calls", () => {
  expect(
    skillOfferTurn([turn(1), turn(2)], calls(2, ["web_fetch", "browser_open", "file_create"])),
  ).toBe(2)
})

test("not for a short, running, failed or older turn, or one that saved a skill", () => {
  const work = ["web_fetch", "web_fetch", "web_fetch"]

  expect(skillOfferTurn([turn(1)], calls(1, ["web_fetch", "web_fetch"]))).toBeNull()
  expect(skillOfferTurn([turn(1, { endedAt: null })], calls(1, work))).toBeNull()
  expect(skillOfferTurn([turn(1, { failed: true })], calls(1, work))).toBeNull()
  expect(skillOfferTurn([turn(1), turn(2)], calls(1, work))).toBeNull()
  expect(skillOfferTurn([turn(1)], calls(1, [...work, "kriya__skill_save"]))).toBeNull()
})
