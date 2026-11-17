import { expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"

import { SandboxExecution, type SandboxTurn } from "./execution"

const turn: SandboxTurn = {
  engineId: "codex",
  stopKey: "bot:turn",
  credentials: { openaiKey: "test-key" },
  skills: [],
  cwd: "/workspace/1",
  model: "default",
  text: "hello",
  persona: "",
  transcript: "",
  resumeCursor: null,
  mcpServers: [],
}

const bridge = { event: () => {}, permission: async () => false }
const deliveries = { prompted: async () => false, markPrompted: async () => {} }
const files = {
  run: async () => "",
  writeFile: async () => "",
  exists: async () => false,
  copyBlob: async () => {},
}

test("stop during container setup prevents launching and releases model-list admission", async () => {
  const ready = Promise.withResolvers<Pick<Container, "exec">>()
  let launches = 0
  const container = {
    ...files,
    container: () => ready.promise,
  }
  const execution = new SandboxExecution(container, deliveries, async () => {})
  const running = execution.runAcpTurn(turn, bridge)

  expect(
    await execution
      .listModels("codex", turn.credentials)
      .catch((cause: unknown) => errorMessage(cause, "Unexpected failure")),
  ).toBe("A turn is running; listing models later")
  execution.stopTurn(turn.stopKey)
  ready.resolve({
    exec: async () => {
      launches++

      throw new Error("test launch")
    },
  })

  expect(await running.catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))).toBe(
    "The turn was stopped",
  )
  expect(launches).toBe(0)
  expect(await execution.steerTurn(turn.stopKey, "continue")).toBe("idle")
  expect(
    await execution
      .listModels("codex", turn.credentials)
      .catch((cause: unknown) => errorMessage(cause, "Unexpected failure")),
  ).toBe("test launch")
  expect(launches).toBe(1)
})

test("failed workspace preparation releases cancellation and model-list state", async () => {
  const execution = new SandboxExecution(
    {
      ...files,
      container: async () => {
        throw new Error("container unavailable")
      },
    },
    deliveries,
    async () => {},
  )

  expect(
    await execution
      .runAcpTurn(turn, bridge)
      .catch((cause: unknown) => errorMessage(cause, "Unexpected failure")),
  ).toBe("container unavailable")
  execution.stopTurn(turn.stopKey)
  expect(await execution.steerTurn(turn.stopKey, "continue")).toBe("idle")
  expect(
    await execution
      .listModels("codex", turn.credentials)
      .catch((cause: unknown) => errorMessage(cause, "Unexpected failure")),
  ).toBe("container unavailable")
})
