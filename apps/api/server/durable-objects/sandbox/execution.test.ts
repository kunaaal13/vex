import { expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"
import { sha256Text } from "@vex/core/utils/hash"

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
  const execution = new SandboxExecution(container, deliveries, async () => true)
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
    async () => true,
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

/** A CLI that exits at once: the turn fails, then the execution kills and reseals it. */
function exitedCli(): ExecProcess {
  return {
    stdin: new WritableStream(),
    stdout: new ReadableStream({ start: (controller) => controller.close() }),
    stderr: null,
    pid: 1,
    isPty: false,
    exitCode: Promise.resolve(0),
    output: async () => ({ stdout: new ArrayBuffer(0), stderr: new ArrayBuffer(0), exitCode: 0 }),
    kill: () => {},
    resize: () => {},
  }
}

/** An in-memory ACP CLI that completes a prompt and offers one model. */
function successfulCli(): ExecProcess {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let output: ReadableStreamDefaultController<Uint8Array> | undefined
  const replies = new Map<string, object>([
    ["initialize", { protocolVersion: 1, agentCapabilities: {} }],
    [
      "session/new",
      {
        sessionId: "fixture",
        models: {
          currentModelId: "fixture-model",
          availableModels: [{ modelId: "fixture-model", name: "Fixture model" }],
        },
      },
    ],
    ["session/prompt", { stopReason: "end_turn" }],
  ])

  return {
    ...exitedCli(),
    stdout: new ReadableStream({
      start(controller) {
        output = controller
      },
    }),
    stdin: new WritableStream({
      write(bytes) {
        for (const line of decoder.decode(bytes).split("\n").filter(Boolean)) {
          const request: { id?: number; method: string } = JSON.parse(line)

          if (request.id === undefined) continue

          const result = replies.get(request.method) ?? {}
          const reply = JSON.stringify({ jsonrpc: "2.0", id: request.id, result })

          output?.enqueue(encoder.encode(`${reply}\n`))
        }
      },
    }),
  }
}

/** A one-file skill named `name`. */
function skill(name: string) {
  return { name, markdown: name, files: [] }
}

/** A container whose files live in a map, so tests see what each turn left behind. */
function fileContainer(exec: (cmd: string[]) => Promise<ExecProcess>) {
  const written = new Map<string, string>()
  const log: string[] = []

  return {
    written,
    log,
    run: async (argv: string[]) => {
      log.push(argv.join(" "))

      return argv[0] === "cat" ? (written.get(argv[1] ?? "") ?? "") : ""
    },
    writeFile: async (path: string, content: string) => {
      log.push(`write ${path}`)
      written.set(path, content)

      return ""
    },
    exists: async () => false,
    copyBlob: async () => {},
    container: async () => ({ exec }),
  }
}

test("a second turn on the same engine waits instead of rewriting the running turn's skills", async () => {
  const launched = Promise.withResolvers<void>()
  const first = Promise.withResolvers<ExecProcess>()
  let launches = 0

  const container = fileContainer(() => {
    launches++

    if (launches > 1) return Promise.resolve(exitedCli())

    launched.resolve()

    return first.promise
  })

  const execution = new SandboxExecution(container, deliveries, async () => true)
  const running = execution.runAcpTurn({ ...turn, skills: [skill("first")] }, bridge)

  await launched.promise

  const mark = container.log.length
  const second = execution.runAcpTurn(
    { ...turn, stopKey: "other:turn", cwd: "/workspace/2", skills: [skill("second")] },
    bridge,
  )

  for (let tick = 0; tick < 20; tick++) await Promise.resolve()

  // The first CLI is still running: its skills folder and login are untouched.
  expect(container.log.slice(mark)).toEqual([])
  first.resolve(exitedCli())
  await running.catch(() => undefined)
  await second.catch(() => undefined)
  expect(launches).toBe(2)
  expect(container.log.slice(mark)).toContain("rm -rf /home/agent/.codex/skills")
})

test("a stopped turn leaves the engine's queue without waiting for the running turn", async () => {
  const first = Promise.withResolvers<ExecProcess>()
  const launched = Promise.withResolvers<void>()

  const container = fileContainer(() => {
    launched.resolve()

    return first.promise
  })

  const execution = new SandboxExecution(container, deliveries, async () => true)
  const running = execution.runAcpTurn(turn, bridge)

  await launched.promise

  const queued = execution.runAcpTurn({ ...turn, stopKey: "other:turn" }, bridge)

  execution.stopTurn("other:turn")
  expect(await queued.catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))).toBe(
    "The turn was stopped",
  )
  first.resolve(exitedCli())
  await running.catch(() => undefined)
})

test("a turn queued with a login another turn refreshed starts from the refreshed login", async () => {
  const sealed: string[] = []
  const auth = "/home/agent/.codex/auth.json"
  const login = { ...turn, credentials: { codexAuth: "login-1" } }
  let launches = 0

  const container = fileContainer(async () => {
    launches++

    // The CLI rotates its refresh token, as Codex and Claude do.
    if (launches === 1) container.written.set(auth, "login-2")

    return exitedCli()
  })

  const execution = new SandboxExecution(container, deliveries, async (_engineId, content) => {
    sealed.push(content)

    return true
  })

  await execution.runAcpTurn(login, bridge).catch(() => undefined)
  expect(sealed).toEqual(["login-2"])

  // Opened from the vault before the first turn resealed, so it carries the replaced login.
  await execution.runAcpTurn({ ...login, stopKey: "other:turn" }, bridge).catch(() => undefined)
  expect(launches).toBe(2)
  expect(container.written.get(auth)).toBe("login-2")
  expect(sealed).toEqual(["login-2"])
})

interface LoginSaveAttempt {
  content: string
  previous: string
}

test("a later launch retries the same login refresh after a temporary save failure", async () => {
  const auth = "/home/agent/.codex/auth.json"
  const login = {
    ...turn,
    credentials: { codexAuth: "original login" },
  }
  const attempts: LoginSaveAttempt[] = []
  let launches = 0
  const container = fileContainer(async () => {
    launches += 1

    if (launches === 1) container.written.set(auth, "refreshed login")

    return successfulCli()
  })
  const execution = new SandboxExecution(
    container,
    deliveries,
    async (_engine, content, previous) => {
      attempts.push({ content, previous })

      if (attempts.length <= 2) throw new Error("Temporary save failure")

      return true
    },
  )

  const result = await execution.runAcpTurn(login, bridge)

  expect(result.stopReason).toBe("end_turn")
  const before = [...container.log]
  const failure = await execution
    .runAcpTurn({ ...login, stopKey: "other:turn" }, bridge)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(failure).toBe("Could not confirm the saved CLI sign-in. Try again.")
  expect(launches).toBe(1)
  expect(container.log).toEqual(before)

  await execution.runAcpTurn({ ...login, stopKey: "third:turn" }, bridge)

  const previous = await sha256Text("original login")

  expect(launches).toBe(2)
  expect(attempts).toEqual([
    { content: "refreshed login", previous },
    { content: "refreshed login", previous },
    { content: "refreshed login", previous },
  ])
  expect(container.written.get(auth)).toBe("refreshed login")
})

test("a completed model list survives a lost refresh receipt", async () => {
  const credentials = { codexAuth: "original model login" }
  const auth = "/home/agent/.models-codex/auth.json"
  const container = fileContainer(async () => {
    container.written.set(auth, "refreshed model login")

    return successfulCli()
  })
  const execution = new SandboxExecution(container, deliveries, async () => {
    throw new Error("Temporary save failure")
  })

  const models = await execution.listModels("codex", credentials)

  expect(models).toEqual([{ id: "fixture-model", name: "Fixture model" }])
})

test("a rejected refresh fences a queued credential lineage without blocking a replaced login", async () => {
  const auth = "/home/agent/.codex/auth.json"
  const login = { ...turn, credentials: { codexAuth: "old login" } }
  const refreshEntered = Promise.withResolvers<void>()
  const rejection = Promise.withResolvers<boolean>()
  let launches = 0
  const container = fileContainer(async () => {
    launches += 1

    if (launches <= 2) container.written.set(auth, `rotation ${launches}`)

    return successfulCli()
  })
  const execution = new SandboxExecution(container, deliveries, async (_engine, content) => {
    if (content === "rotation 1") return true

    refreshEntered.resolve()

    return rejection.promise
  })

  await execution.runAcpTurn(login, bridge)

  const refresh = execution.runAcpTurn(
    { ...login, credentials: { codexAuth: "rotation 1" } },
    bridge,
  )

  await refreshEntered.promise

  const mark = container.log.length
  const queued = execution
    .runAcpTurn({ ...login, stopKey: "queued:turn" }, bridge)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  rejection.resolve(false)
  await refresh
  const failure = await execution
    .runAcpTurn({ ...login, credentials: { codexAuth: "rotation 1" } }, bridge)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(await queued).toBe(
    "The saved CLI sign-in has changed. Try again with the current sign-in.",
  )
  expect(failure).toBe("The saved CLI sign-in has changed. Try again with the current sign-in.")
  expect(container.log.slice(mark)).toEqual([])
  expect(launches).toBe(2)

  await execution.runAcpTurn({ ...login, credentials: { codexAuth: "replacement" } }, bridge)
  expect(launches).toBe(3)
  expect(container.written.get(auth)).toBe("replacement")
})

test("a CLI with missing stdio is stopped for both a turn and model listing", async () => {
  let killed = 0
  const container = fileContainer(async () => ({
    ...exitedCli(),
    stdin: null,
    kill: () => {
      killed += 1
    },
  }))
  const execution = new SandboxExecution(container, deliveries, async () => true)
  const turnError = await execution
    .runAcpTurn(turn, bridge)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))
  const listError = await execution
    .listModels("codex", turn.credentials)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(turnError).toBe("The engine process has no stdio")
  expect(listError).toBe("The engine process has no stdio")
  expect(killed).toBe(2)
})

test("an unavailable diagnostics stream does not leak a rejected promise or the CLI", async () => {
  let killed = false
  const container = fileContainer(async () => ({
    ...exitedCli(),
    stderr: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("Diagnostics stream closed"))
      },
    }),
    kill: () => {
      killed = true
    },
  }))
  const execution = new SandboxExecution(container, deliveries, async () => true)

  await execution.runAcpTurn(turn, bridge).catch(() => undefined)

  expect(killed).toBe(true)
})

test("a login that cannot be saved never replaces the turn's own outcome", async () => {
  const auth = "/home/agent/.codex/auth.json"
  const login = { ...turn, credentials: { codexAuth: "login-1" } }

  const container = fileContainer(async () => {
    container.written.set(auth, "login-2")

    return exitedCli()
  })

  const execution = new SandboxExecution(container, deliveries, async () => {
    throw new Error("vault unavailable")
  })

  const failure = await execution
    .runAcpTurn(login, bridge)
    .then(() => "completed")
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(failure).not.toContain("vault unavailable")

  // A later launch must not start with an unconfirmed login update.
  const later = await execution
    .runAcpTurn({ ...login, stopKey: "other:turn" }, bridge)
    .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(later).toBe("Could not confirm the saved CLI sign-in. Try again.")
  expect(container.written.get(auth)).toBe("login-2")
})
