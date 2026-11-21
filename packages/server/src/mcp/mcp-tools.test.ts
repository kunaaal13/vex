import { expect, test } from "bun:test"

import { InMemoryTransport, type JSONRPCMessage } from "@modelcontextprotocol/server"
import { isNumber } from "@vex/core/utils/guards"
import { z } from "zod"

import { ACT_SCOPE, buildMcpServer, READ_SCOPE, type VexMcpApi } from "./mcp-tools"

/** An API that knows one bot and records every card answer. */
const none = async () => []

function fakeApi(answers: { cardId: string; allow: boolean }[]): VexMcpApi {
  return {
    listBots: async () => [{ id: 1, name: "Scout", role: "", engine: "codex" }],
    listRooms: none,
    inbox: none,
    listChats: none,
    readChat: none,
    listRoutines: none,
    readRoom: none,
    messageBot: async () => ({ chatId: 1, reply: null, status: "queued" }),
    answerCard: async (_botId, cardId, allow) => {
      answers.push({ cardId, allow })
    },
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

test("an act-scoped client can deny a card but has no way to allow one", async () => {
  const answers: { cardId: string; allow: boolean }[] = []
  const request = await connect(fakeApi(answers), [READ_SCOPE, ACT_SCOPE])
  const names = toolNames(await request("tools/list", {}))

  expect(names).toContain("deny_card")
  expect(names).not.toContain("answer_card")

  await request("tools/call", {
    name: "deny_card",
    arguments: { bot: "Scout", card: "card_1", allow: true },
  })

  expect(answers).toEqual([{ cardId: "card_1", allow: false }])
})

test("a read-only client gets no card tool", async () => {
  const request = await connect(fakeApi([]), [READ_SCOPE])

  expect(toolNames(await request("tools/list", {}))).not.toContain("deny_card")
})
