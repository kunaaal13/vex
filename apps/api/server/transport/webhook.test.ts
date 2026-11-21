import { expect, test } from "bun:test"

import { webhook, type WebhookDeps } from "./webhook"

const PATH = "/hooks/user-1/7/3/abcdefghijklmnopqrstuvwxyz"

function deps(options: { live?: boolean; bots?: number[] }, woken: string[]): WebhookDeps {
  return {
    accountLive: async () => options.live ?? true,
    hasBot: async (userId, botId) => {
      woken.push(`hub:${userId}`)

      return (options.bots ?? [7]).includes(botId)
    },
    deliver: async (userId, botId) => {
      woken.push(`bot:${userId}:${botId}`)

      return 202
    },
  }
}

function post(path = PATH) {
  const url = `https://vex.test${path}`

  return [new Request(url, { method: "POST", body: "{}" }), new URL(url)] as const
}

test("a delivery for a known bot reaches it", async () => {
  const woken: string[] = []
  const response = await webhook(...post(), deps({}, woken))

  expect(response.status).toBe(202)
  expect(woken).toEqual(["hub:user-1", "bot:user-1:7"])
})

test("an unknown account wakes no Durable Object", async () => {
  const woken: string[] = []
  const response = await webhook(...post(), deps({ live: false }, woken))

  expect(response.status).toBe(404)
  expect(woken).toEqual([])
})

test("a bot id the account does not have never wakes a BotAgent", async () => {
  const woken: string[] = []
  const response = await webhook(...post(), deps({ bots: [8] }, woken))

  expect(response.status).toBe(404)
  expect(woken).toEqual(["hub:user-1"])
})
