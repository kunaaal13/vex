import { expect, test } from "bun:test"

import type { ToRunner } from "@vex/core/protocol/runner"

import { RunnerRequests } from "./requests"

function setup() {
  const sent: ToRunner[] = []

  const requests = new RunnerRequests(
    { rows: () => [], capable: () => false, listRunners: () => [] },
    () => false,
    (_runnerId, message) => sent.push(message),
  )

  return { requests, sent }
}

test("model replies settle only their matching request, including runner errors", async () => {
  const { requests, sent } = setup()
  const first = requests.listModels("runner", "codex")
  const second = requests.listModels("runner", "claude-code")
  const firstMessage = sent[0]
  const secondMessage = sent[1]

  if (firstMessage?.type !== "models.list" || secondMessage?.type !== "models.list") {
    throw new Error("Model requests were not sent")
  }

  requests.handle({ type: "models.result", requestId: "unrelated", models: [] })
  requests.handle({
    type: "models.result",
    requestId: secondMessage.requestId,
    models: [{ id: "model", name: "Model" }],
  })
  requests.handle({
    type: "models.result",
    requestId: firstMessage.requestId,
    models: [],
    error: "CLI unavailable",
  })
  expect(await second).toEqual([{ id: "model", name: "Model" }])
  expect(await first.catch((cause: Error) => cause.message)).toContain("CLI unavailable")
})

test("removed runners reject folder requests without sending work", async () => {
  const { requests, sent } = setup()

  expect(
    await requests
      .listDirs({ runnerId: "removed", path: null })
      .catch((cause: Error) => cause.message),
  ).toContain("That runner was removed")
  expect(sent).toHaveLength(0)
})

test("preview availability and dispatch agree when no desktop is online", async () => {
  const { requests, sent } = setup()

  expect(requests.canPreview()).toBe(false)
  expect(
    await requests
      .previewView({ html: "<p>test</p>", appearance: "light" })
      .catch((cause: Error) => cause.message),
  ).toContain("No desktop app is open")
  expect(sent).toHaveLength(0)
})
