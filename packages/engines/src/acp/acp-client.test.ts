import { expect, test } from "bun:test"

import { type AcpTurn, runAcpTurn, TurnSteer } from "./acp-client"

/** A fake ACP agent over in-memory streams: answers every request, refusing `session/set_mode`. */
function refusingAgent(methods: string[]) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let output: ReadableStreamDefaultController<Uint8Array> | null = null

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller
    },
  })

  const stdin = new WritableStream<Uint8Array>({
    write(bytes) {
      for (const line of decoder.decode(bytes).split("\n").filter(Boolean)) {
        const request: { id?: number; method: string } = JSON.parse(line)

        methods.push(request.method)

        if (request.id === undefined) continue

        const result =
          request.method === "session/new"
            ? { sessionId: "s1" }
            : { protocolVersion: 1, agentCapabilities: {} }

        const response =
          request.method === "session/set_mode"
            ? {
                jsonrpc: "2.0",
                id: request.id,
                error: { code: -32602, message: "Mode unavailable" },
              }
            : { jsonrpc: "2.0", id: request.id, result }

        output?.enqueue(encoder.encode(`${JSON.stringify(response)}\n`))
      }
    },
  })

  return { stdin, stdout }
}

test("a CLI that refuses its permission mode never gets the prompt", async () => {
  const methods: string[] = []

  const turn = runAcpTurn(
    refusingAgent(methods),
    {
      cwd: "/tmp",
      model: "default",
      text: "Check the refund",
      persona: "Read only",
      mode: "read-only",
      transcript: "",
      resumeCursor: null,
      mcpServers: [],
    },
    { event: () => undefined, permission: async () => false },
  )

  const failure = await turn.then(
    () => null,
    (cause: unknown) => cause,
  )

  expect(String(failure)).toContain("would not switch to its read-only permission mode")
  expect(methods).toContain("session/set_mode")
  expect(methods).not.toContain("session/prompt")
})

/** What the fake agent answers `initialize` with. */
interface FakeInitialize {
  protocolVersion: number
  agentCapabilities: Record<string, never>
  _meta?: { steering: { supported: boolean } }
}

/** A JSON-RPC response the fake agent writes back. */
interface FakeResponse {
  jsonrpc: "2.0"
  id: number | null
  result: { stopReason: string } | { outcome: string } | { sessionId: string } | FakeInitialize
}

/**
 * A fake ACP agent that keeps the prompt running until it is steered, then ends it. `steerable`
 * sets whether `initialize` advertises the steering extension.
 */
function steerableAgent(steerable: boolean, steered: unknown[]) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let output: ReadableStreamDefaultController<Uint8Array> | null = null
  let promptId: number | null = null

  const send = (message: FakeResponse) =>
    output?.enqueue(encoder.encode(`${JSON.stringify(message)}\n`))

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller
    },
  })

  const stdin = new WritableStream<Uint8Array>({
    write(bytes) {
      for (const line of decoder.decode(bytes).split("\n").filter(Boolean)) {
        const request: { id?: number; method: string; params?: unknown } = JSON.parse(line)

        if (request.method === "session/cancel") {
          send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "cancelled" } })
          continue
        }

        if (request.id === undefined) continue

        if (request.method === "session/prompt") {
          promptId = request.id
          continue
        }

        if (request.method === "_session/steering") {
          steered.push(request.params)
          send({ jsonrpc: "2.0", id: request.id, result: { outcome: "injected" } })
          send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } })
          continue
        }

        if (request.method === "session/new") {
          send({ jsonrpc: "2.0", id: request.id, result: { sessionId: "s1" } })
          continue
        }

        const initialized: FakeInitialize = { protocolVersion: 1, agentCapabilities: {} }

        if (steerable) initialized["_meta"] = { steering: { supported: true } }

        send({ jsonrpc: "2.0", id: request.id, result: initialized })
      }
    },
  })

  return { stdin, stdout }
}

const TURN: AcpTurn = {
  cwd: "/tmp",
  model: "default",
  text: "Summarise the logs",
  persona: "",
  transcript: "",
  resumeCursor: null,
  mcpServers: [],
}

/** Steers once the turn's prompt is out, retrying while the handle is not bound yet. */
async function steerWhenRunning(steering: TurnSteer, text: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const outcome = await steering.steer(text)

    if (outcome !== "idle") return outcome

    await new Promise((resolve) => setTimeout(resolve, 5))
  }

  return "idle"
}

test("a steer goes into the running turn when the CLI supports it", async () => {
  const steered: unknown[] = []
  const steering = new TurnSteer()
  const bridge = { event: () => undefined, permission: async () => false }
  const turn = runAcpTurn(steerableAgent(true, steered), TURN, bridge, undefined, steering)

  expect(await steerWhenRunning(steering, "Only errors, please")).toBe("injected")
  expect((await turn).stopReason).toBe("end_turn")
  expect(steered).toEqual([
    {
      sessionId: "s1",
      prompt: [{ type: "text", text: "Only errors, please" }],
      _meta: { steering: { idleBehavior: "promptRequired" } },
    },
  ])
  // The turn has ended: the handle no longer reaches it.
  expect(await steering.steer("late")).toBe("idle")
})

test("a CLI without the extension answers unsupported, so the caller falls back", async () => {
  const steering = new TurnSteer()
  const stop = new AbortController()
  const bridge = { event: () => undefined, permission: async () => false }

  const turn = runAcpTurn(steerableAgent(false, []), TURN, bridge, stop.signal, steering).catch(
    () => null,
  )

  expect(await steerWhenRunning(steering, "x")).toBe("unsupported")
  stop.abort()
  await turn
})

/** A JSON-RPC message the replaying fake agent writes back. */
interface ReplayMessage {
  jsonrpc: "2.0"
  id?: number
  method?: string
  params?: {
    sessionId: string
    update: { sessionUpdate: "user_message_chunk"; content: { type: "text"; text: string } }
  }
  result?:
    | { stopReason: string }
    | { protocolVersion: number; agentCapabilities: { loadSession: boolean } }
    | Record<string, never>
}

/**
 * A fake ACP agent that can load session `s1`, replaying `history` as the user's prompts, and
 * ends every prompt at once. `methods` records what was asked of it.
 */
function replayingAgent(history: readonly string[], methods: string[]) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let output: ReadableStreamDefaultController<Uint8Array> | null = null

  const send = (message: ReplayMessage) =>
    output?.enqueue(encoder.encode(`${JSON.stringify(message)}\n`))

  const stdout = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller
    },
  })

  const stdin = new WritableStream<Uint8Array>({
    write(bytes) {
      for (const line of decoder.decode(bytes).split("\n").filter(Boolean)) {
        const request: { id?: number; method: string } = JSON.parse(line)

        methods.push(request.method)

        if (request.id === undefined) continue

        if (request.method === "initialize") {
          send({
            jsonrpc: "2.0",
            id: request.id,
            result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
          })
          continue
        }

        if (request.method === "session/load") {
          for (const text of history) {
            send({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s1",
                update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } },
              },
            })
          }

          send({ jsonrpc: "2.0", id: request.id, result: {} })
          continue
        }

        send({ jsonrpc: "2.0", id: request.id, result: { stopReason: "end_turn" } })
      }
    },
  })

  return { stdin, stdout }
}

/** An in-memory `DeliveryLog` that starts with `prompted`. */
function memoryDeliveries(prompted: string[]) {
  return {
    prompted: async (id: string) => prompted.includes(id),
    markPrompted: async (id: string) => {
      prompted.push(id)
    },
  }
}

const REDELIVERED: AcpTurn = { ...TURN, resumeCursor: "s1", deliveryId: "3:41:c-9" }
const quietBridge = { event: () => undefined, permission: async () => false }

test("a first delivery is recorded before its prompt goes out", async () => {
  const methods: string[] = []
  const prompted: string[] = []

  await runAcpTurn(
    replayingAgent([], methods),
    REDELIVERED,
    quietBridge,
    undefined,
    undefined,
    memoryDeliveries(prompted),
  )

  expect(prompted).toEqual(["3:41:c-9"])
  expect(methods).toContain("session/prompt")
})

test("a redelivered turn the session already has fails instead of running twice", async () => {
  const methods: string[] = []

  const failure = await runAcpTurn(
    replayingAgent(["Earlier", TURN.text], methods),
    REDELIVERED,
    quietBridge,
    undefined,
    undefined,
    memoryDeliveries(["3:41:c-9"]),
  ).then(
    () => null,
    (cause: unknown) => cause,
  )

  expect(String(failure)).toContain("had already reached the CLI")
  expect(methods).not.toContain("session/prompt")
})

test("a redelivered turn the session never got runs", async () => {
  const methods: string[] = []

  const result = await runAcpTurn(
    replayingAgent(["Earlier"], methods),
    REDELIVERED,
    quietBridge,
    undefined,
    undefined,
    memoryDeliveries(["3:41:c-9"]),
  )

  expect(result.stopReason).toBe("end_turn")
  expect(methods).toContain("session/prompt")
})

test("a redelivered turn with no session to read back fails as unsure", async () => {
  const methods: string[] = []

  const failure = await runAcpTurn(
    replayingAgent([], methods),
    { ...REDELIVERED, resumeCursor: null },
    quietBridge,
    undefined,
    undefined,
    memoryDeliveries(["3:41:c-9"]),
  ).then(
    () => null,
    (cause: unknown) => cause,
  )

  expect(String(failure)).toContain("could not tell")
  expect(methods).not.toContain("session/prompt")
})
