import { expect, test } from "bun:test"

import { runAcpTurn } from "./acp-client"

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
        const request = JSON.parse(line) as { id?: number; method: string }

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
