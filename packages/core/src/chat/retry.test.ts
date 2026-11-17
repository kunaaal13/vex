import { expect, test } from "bun:test"

import type { ChatMessage } from "./messages"
import { continuationText, retryPlan, turnRanTools } from "./retry"
import type { ToolCallView } from "./tool-calls"

const message = (
  turnId: number,
  firstSeq: number,
  role: ChatMessage["role"],
  text: string,
): ChatMessage => ({
  threadId: 1,
  turnId,
  role,
  text,
  status: role === "user" ? "done" : "error",
  firstSeq,
  lastSeq: firstSeq,
})

const call = (turnId: number, status: ToolCallView["status"] = "ok"): ToolCallView => ({
  callId: `c${turnId}`,
  threadId: 1,
  turnId,
  name: "file_create",
  status,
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
})

const failure = "Could not reach Claude. Try again in a moment.\n\nReference: network/http-503"

test("a turn without tools sends its request again", () => {
  const failed = message(2, 4, "assistant", failure)
  const messages = [message(1, 1, "user", "first"), message(2, 3, "user", "second"), failed]

  expect(retryPlan(failed, messages, [call(1)])).toEqual({ kind: "again", text: "second" })
})

test("an older failure resends its own turn's request, not the newest one", () => {
  const failed = message(1, 2, "assistant", failure)
  const messages = [message(1, 1, "user", "first"), failed, message(2, 3, "user", "second")]

  expect(retryPlan(failed, messages, [])).toEqual({ kind: "again", text: "first" })
})

test("a turn that used tools continues instead, quoting the short error", () => {
  const failed = message(2, 4, "assistant", failure)
  const messages = [message(2, 3, "user", "write the report"), failed]
  const plan = retryPlan(failed, messages, [call(2, "running")])

  expect(plan?.kind).toBe("continue")
  expect(plan?.text).toStartWith("The last attempt stopped partway (Could not reach Claude.).")
  expect(plan?.text).toContain("don't repeat steps that worked")
  expect(plan?.text).not.toContain("write the report")
})

test("tool calls in other turns do not count", () => {
  expect(turnRanTools(2, [call(1), call(3)])).toBe(false)
  expect(turnRanTools(2, [call(2, "failed")])).toBe(true)
})

test("a long error is capped, and one without words says so", () => {
  const long = `The reply failed: ${"x".repeat(400)}\n\nReference: unknown`

  expect(continuationText(message(1, 2, "assistant", long))).toContain(
    `(The reply failed: ${"x".repeat(142)})`,
  )
  expect(continuationText(message(1, 2, "assistant", "old failure"))).toContain("(unknown error)")
})

test("no request before the failure gives nothing to retry", () => {
  const failed = message(1, 1, "assistant", failure)

  expect(retryPlan(failed, [failed], [])).toBeNull()
})
