import { expect, test } from "bun:test"

import {
  RunnerGitInput,
  RunnerRestoreInput,
  RunnerSummary,
  type ToRunner,
} from "@vex/core/protocol/runner"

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

  requests.handle({ type: "models.result", requestId: "unrelated", models: [] }, "runner")
  requests.handle(
    {
      type: "models.result",
      requestId: secondMessage.requestId,
      models: [{ id: "model", name: "Model" }],
    },
    "runner",
  )
  requests.handle(
    {
      type: "models.result",
      requestId: firstMessage.requestId,
      models: [],
      error: "CLI unavailable",
    },
    "runner",
  )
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

test("a guard disconnect returns no score and a later review can complete", async () => {
  let disconnected = true
  const sent: ToRunner[] = []
  const runner = RunnerSummary.parse({
    id: "runner",
    name: "review runner",
    engines: [],
    online: true,
    version: null,
    outdated: false,
    capabilities: ["guard"],
    lastSeenAt: null,
    createdAt: 1,
  })
  const requests = new RunnerRequests(
    { rows: () => [], capable: () => true, listRunners: () => [runner] },
    () => true,
    (_runnerId, message) => {
      if (disconnected) throw new Error("Runner disconnected")

      sent.push(message)
    },
  )
  const failed = await requests.reviewWithGuard("Review an ordinary read").catch(() => "rejected")

  expect(failed).toEqual({ ok: false, error: "Could not reach the runner for review" })
  disconnected = false

  const result = requests.reviewWithGuard("Review another ordinary read")
  const message = sent.at(-1)

  if (message?.type !== "guard.review") throw new Error("Guard request was not sent")

  requests.handle({ type: "guard.reviewed", requestId: message.requestId, pDeny: 0.4 }, "runner")
  expect(await result).toEqual({ ok: true, pDeny: 0.4 })
})

test("model and preview reads cleanly reject a send failure and can run again", async () => {
  let offline = true
  const sent: ToRunner[] = []
  const runner = RunnerSummary.parse({
    id: "runner",
    name: "desktop runner",
    engines: ["codex"],
    online: true,
    version: null,
    outdated: false,
    capabilities: ["preview"],
    lastSeenAt: null,
    createdAt: 1,
  })
  const requests = new RunnerRequests(
    { rows: () => [], capable: () => true, listRunners: () => [runner] },
    () => !offline,
    (_runnerId, message) => {
      if (offline) throw new Error("Socket send failed")

      sent.push(message)
    },
  )
  const firstModels = await requests
    .listModels("runner", "codex")
    .catch((cause: Error) => cause.message)
  const firstPreview = await requests
    .previewView({ html: "<p>test</p>", appearance: "light" })
    .catch((cause: Error) => cause.message)

  expect(firstModels).toBe("Could not reach the runner to list models")
  expect(firstPreview).toBe("Could not reach the desktop app to check the view")
  offline = false

  const models = requests.listModels("runner", "codex")
  const preview = requests.previewView({ html: "<p>test</p>", appearance: "light" })
  const modelMessage = sent[0]
  const previewMessage = sent[1]

  if (modelMessage?.type !== "models.list" || previewMessage?.type !== "view.preview") {
    throw new Error("Expected two read requests")
  }

  const report = { layouts: [], console: [] }

  requests.handle(
    { type: "models.result", requestId: modelMessage.requestId, models: [] },
    "runner",
  )
  requests.handle(
    { type: "view.previewed", requestId: previewMessage.requestId, preview: report },
    "runner",
  )
  expect(await models).toEqual([])
  expect(await preview).toEqual(report)
})

test("a disconnected restore reports an uncertain result without retrying", async () => {
  let offline = true
  const sent: ToRunner[] = []
  const requests = new RunnerRequests(
    { rows: () => [], capable: () => true, listRunners: () => [] },
    () => true,
    (_runnerId, message) => {
      sent.push(message)

      if (offline) throw new Error("Socket send failed")
    },
  )
  const input = RunnerRestoreInput.parse({
    runnerId: "runner",
    folder: "bot-1",
    ref: "refs/vex/undo",
  })
  const first = await requests.restoreFiles(input).catch((cause: Error) => cause.message)

  expect(first).toBe("The runner could not confirm the restore. Check the files before retrying.")
  expect(sent).toHaveLength(1)
  offline = false

  const again = requests.restoreFiles(input)
  const message = sent.at(-1)

  if (message?.type !== "files.restore") throw new Error("Expected a restore")

  requests.handle(
    { type: "files.restored", requestId: message.requestId, result: { restored: 1, removed: 0 } },
    "runner",
  )
  expect(await again).toEqual({ restored: 1, removed: 0 })
})

test("project request disconnects distinguish reads from unconfirmed writes", async () => {
  let offline = true
  const sent: ToRunner[] = []
  const requests = new RunnerRequests(
    {
      rows: () => [
        {
          id: "runner",
          name: "test runner",
          token_hash: "fixture",
          engines: "[]",
          version: null,
          protocol: 3,
          capabilities: "[]",
          created_at: 1,
          last_seen: null,
        },
      ],
      capable: () => true,
      listRunners: () => [],
    },
    () => true,
    (_runnerId, message) => {
      sent.push(message)

      if (offline) throw new Error("Socket send failed")
    },
  )
  const input = RunnerGitInput.parse({
    runnerId: "runner",
    project: { id: 1, path: "/fixture/project" },
    action: { kind: "push" },
  })
  const read = await requests
    .runGit({ ...input, action: { kind: "status" } })
    .catch((cause: Error) => cause.message)
  const write = await requests.runGit(input).catch((cause: Error) => cause.message)

  expect(read).toBe("Could not reach the runner to run git actions")
  expect(write).toBe(
    "The runner could not confirm the git action. Check the repository before retrying.",
  )
  expect(sent).toHaveLength(2)
  offline = false

  const dirs = requests.listDirs({ runnerId: "runner", path: null })
  const message = sent.at(-1)

  if (message?.type !== "dirs.list") throw new Error("Expected a folder listing")

  const listing = {
    path: "/fixture",
    home: "/fixture",
    parent: null,
    branch: null,
    git: false,
    dirs: [],
  }

  requests.handle({ type: "dirs.listed", requestId: message.requestId, listing }, "runner")
  expect(await dirs).toEqual(listing)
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
