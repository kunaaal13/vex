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

/** An online runner that advertises the local guard. */
function guardRunner(id: string) {
  return {
    id,
    name: id,
    engines: [],
    online: true,
    version: "test",
    outdated: false,
    capabilities: ["guard"],
    lastSeenAt: null,
    createdAt: 0,
  }
}

function guardSetup(busy: string[]) {
  const sent: { runnerId: string; message: ToRunner }[] = []
  const requests = new RunnerRequests(
    {
      rows: () => [],
      capable: () => true,
      listRunners: () => [guardRunner("a"), guardRunner("b")],
    },
    () => true,
    (runnerId, message) => sent.push({ runnerId, message }),
    (runnerId) => busy.includes(runnerId),
  )

  return { requests, sent }
}

test("a guard review never goes to a runner that is executing a turn", async () => {
  const { requests, sent } = guardSetup(["a"])
  const review = requests.reviewWithGuard("prompt")
  const request = sent[0]

  if (request?.message.type !== "guard.review") throw new Error("No review was sent")

  expect(request.runnerId).toBe("b")
  requests.handle({ type: "guard.reviewed", requestId: request.message.requestId, pDeny: 0.1 }, "b")
  expect(await review).toEqual({ ok: true, pDeny: 0.1 })
})

test("with every guard runner busy there is no score, never an approval", async () => {
  const { requests, sent } = guardSetup(["a", "b"])

  expect(await requests.reviewWithGuard("prompt")).toMatchObject({ ok: false })
  expect(sent).toEqual([])
})

test("only the runner asked may score a review", async () => {
  const { requests, sent } = guardSetup([])
  const review = requests.reviewWithGuard("prompt")
  const request = sent[0]

  if (request?.message.type !== "guard.review") throw new Error("No review was sent")

  requests.handle({ type: "guard.reviewed", requestId: request.message.requestId, pDeny: 0 }, "b")
  requests.handle({ type: "guard.reviewed", requestId: request.message.requestId, pDeny: 0.9 }, "a")
  expect(await review).toEqual({ ok: true, pDeny: 0.9 })
})
