import { expect, test } from "bun:test"

import { InboxEntry, InboxKind } from "@vex/core/inbox/schema"
import { ASK_USER } from "@vex/core/tools/ask-user"

import { inboxGuidance } from "./inbox-guidance"

const entry = InboxEntry.parse({
  kind: "card",
  botId: 1,
  threadId: 1,
  threadTitle: "Review the release",
  text: "Waiting for a response",
  at: 0,
  pinned: false,
})

test("every Inbox kind has a visible reason and a safe navigation step", () => {
  for (const kind of InboxKind.options) {
    const guidance = inboxGuidance({ ...entry, kind })

    expect(guidance.reason.length).toBeGreaterThan(0)
    expect(guidance.next).toMatch(/chat|reply/)
    expect(guidance.next).not.toMatch(/approve|retry/i)
  }
})

test("only an actual question offers an inline answer", () => {
  expect(
    inboxGuidance({
      ...entry,
      card: { id: "question", action: ASK_USER.name, detail: "Which branch?" },
    }),
  ).toEqual({ reason: "Question for you", next: "Answer below or open chat" })

  for (const action of ["request_secret", "browser_handoff", "shell", "unknown"]) {
    expect(
      inboxGuidance({ ...entry, card: { id: action, action, detail: "Needs your response" } }),
    ).toEqual({ reason: "Response needed", next: "Open chat to respond" })
  }

  expect(inboxGuidance(entry).next).toBe("Open chat to respond")
})
