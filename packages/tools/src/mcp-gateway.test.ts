import { describe, expect, test } from "bun:test"

import { gatewayCallId, handleGatewayMessage } from "./mcp-gateway"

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
