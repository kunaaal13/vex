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
