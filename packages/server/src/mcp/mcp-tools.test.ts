import { expect, test } from "bun:test"

import { InMemoryTransport, type JSONRPCMessage } from "@modelcontextprotocol/server"
import { isNumber } from "@vex/core/utils/guards"
import { z } from "zod"

import { ACT_SCOPE, buildMcpServer, READ_SCOPE, type VexMcpApi } from "./mcp-tools"

const none = async () => []

/** An API that knows one bot. Card decisions do not have an MCP API. */
function fakeApi(): VexMcpApi {
  return {
    listBots: async () => [{ id: 1, name: "Scout", role: "", engine: "codex" }],
    listRooms: none,
    inbox: none,
    listChats: none,
    readChat: none,
    listRoutines: none,
    readRoom: none,
    messageBot: async () => ({ chatId: 1, reply: null, status: "queued" }),
    runRoutine: async () => ({ chatId: 1 }),
    messageRoom: async () => {},
  }
}

/** Connects a raw JSON-RPC client to the server and returns a request function. */
async function connect(api: VexMcpApi, scopes: string[]) {
  const [client, server] = InMemoryTransport.createLinkedPair()
  const waiting = new Map<number, (message: JSONRPCMessage) => void>()
  let next = 0

  client.onmessage = (message) => {
    if ("id" in message && isNumber(message.id)) waiting.get(message.id)?.(message)
  }

  await buildMcpServer(api, scopes).connect(server)
  await client.start()

  const request = (method: string, params: Record<string, unknown>) => {
    next += 1

    const id = next
    const answered = new Promise<JSONRPCMessage>((resolve) => waiting.set(id, resolve))

    void client.send({ jsonrpc: "2.0", id, method, params })

    return answered
  }

  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  })
  await client.send({ jsonrpc: "2.0", method: "notifications/initialized" })

  return request
}

const ToolList = z.object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) })

function toolNames(message: JSONRPCMessage): string[] {
  return ToolList.parse(message).result.tools.map((tool) => tool.name)
}

test("an act-scoped client can message bots and rooms but cannot settle a card", async () => {
  const request = await connect(fakeApi(), [READ_SCOPE, ACT_SCOPE])
  const names = toolNames(await request("tools/list", {}))

  expect(names).toContain("inbox")
  expect(names).toContain("message_bot")
  expect(names).toContain("message_room")
  expect(names).not.toContain("deny_card")
  expect(names).not.toContain("answer_card")
})

test("a read-only client gets no card tool", async () => {
  const request = await connect(fakeApi(), [READ_SCOPE])
  const names = toolNames(await request("tools/list", {}))

  expect(names).toContain("inbox")
  expect(names).not.toContain("deny_card")
  expect(names).not.toContain("answer_card")
})
