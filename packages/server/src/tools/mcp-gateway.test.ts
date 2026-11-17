import { describe, expect, test } from "bun:test"

import {
  GATEWAY_KEEPALIVE_MS,
  gatewayCallId,
  handleGatewayMessage,
  keepaliveChunk,
  keepaliveFor,
  sseMessage,
} from "./mcp-gateway"

describe("gatewayCallId", () => {
  test("a resent request gets the same id, whatever the key order", async () => {
    expect(await gatewayCallId(7, 3, "commitment_propose", { a: 1, b: 2 })).toBe(
      await gatewayCallId(7, 3, "commitment_propose", { b: 2, a: 1 }),
    )
  })

  test("a new request, turn, tool or argument gets a new id", async () => {
    const base = await gatewayCallId(7, 3, "commitment_propose", { a: 1 })

    expect(await gatewayCallId(7, 4, "commitment_propose", { a: 1 })).not.toBe(base)
    expect(await gatewayCallId(8, 3, "commitment_propose", { a: 1 })).not.toBe(base)
    expect(await gatewayCallId(7, 3, "commitment_list", { a: 1 })).not.toBe(base)
    expect(await gatewayCallId(7, 3, "commitment_propose", { a: 2 })).not.toBe(base)
  })
})

describe("handleGatewayMessage", () => {
  test("passes the JSON-RPC id of tools/call to the turn", async () => {
    const seen: unknown[] = []

    await handleGatewayMessage(
      { jsonrpc: "2.0", id: 42, method: "tools/call", params: { name: "x", arguments: {} } },
      {
        tools: [],
        callTool: async (_name, _args, requestId) => {
          seen.push(requestId)

          return { ok: true, output: "" }
        },
      },
    )

    expect(seen).toEqual([42])
  })
})

describe("gateway keepalive", () => {
  test("only tool calls stream; their id and progress token come along", () => {
    expect(keepaliveFor({ jsonrpc: "2.0", id: 1, method: "tools/list" })).toBeNull()
    expect(
      keepaliveFor({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "ask_user", _meta: { progressToken: "p1" } },
      }),
    ).toEqual({ id: 7, progressToken: "p1" })
    expect(keepaliveFor({ jsonrpc: "2.0", id: "a", method: "tools/call", params: {} })).toEqual({
      id: "a",
      progressToken: null,
    })
  })

  test("keepalives are progress messages with a token, comments without", () => {
    expect(keepaliveChunk(null, 2)).toBe(": waiting 2\n\n")

    const chunk = keepaliveChunk("p1", 3)

    expect(chunk.startsWith("event: message\ndata: ")).toBe(true)
    expect(JSON.parse(chunk.slice("event: message\ndata: ".length))).toMatchObject({
      method: "notifications/progress",
      params: { progressToken: "p1", progress: 3 },
    })
    expect(sseMessage('{"a":1}')).toBe('event: message\ndata: {"a":1}\n\n')
    expect(GATEWAY_KEEPALIVE_MS).toBeLessThan(60_000)
  })
})
