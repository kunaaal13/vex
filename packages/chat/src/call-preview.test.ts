import { expect, test } from "bun:test"

import { approveLabel, cliCallPreview, toolCallPreview } from "./call-preview"

test("an outgoing email reads as an email", () => {
  const preview = toolCallPreview({ to: ["a@x.com", "b@x.com"], subject: "Hi", body: "Hello" })

  expect(preview).toEqual({ kind: "email", to: "a@x.com, b@x.com", subject: "Hi", body: "Hello" })
  expect(approveLabel(preview ?? undefined)).toBe("Send email")
})

test("other calls read as labelled fields", () => {
  expect(toolCallPreview({ issueId: "LIN-1", due_date: "2026-11-20" })).toEqual({
    kind: "fields",
    fields: [
      { label: "Issue id", value: "LIN-1" },
      { label: "Due date", value: "2026-11-20" },
    ],
  })
  expect(toolCallPreview("plain")).toBeNull()
})

test("a CLI's ask shows its command or its diff", () => {
  const command = cliCallPreview({ kind: "execute", input: { command: ["ls", "-la"] }, diffs: [] })

  expect(command).toEqual({ kind: "command", command: "ls -la" })
  expect(approveLabel(command ?? undefined)).toBe("Run command")

  const diff = cliCallPreview({
    kind: "edit",
    input: {},
    diffs: [{ path: "a.ts", oldText: "a", newText: "b" }],
  })

  expect(approveLabel(diff ?? undefined)).toBe("Apply edit")
})
