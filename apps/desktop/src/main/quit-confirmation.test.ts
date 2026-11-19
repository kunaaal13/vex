import { expect, test } from "bun:test"

import type { DesktopQuitAnswer, DesktopQuitRequest } from "@vex/core/protocol/desktop"

import { confirmQuit } from "./quit-confirmation"

/** One running turn, as the runner reports it. */
const turn = { id: "turn-1", text: "Tidy the settings page", startedAt: 1 }

test("running turns are put to the person, who can keep the app running", async () => {
  const asked: DesktopQuitRequest[] = []
  const quit = await confirmQuit({
    withoutAsking: false,
    restarting: true,
    turns: [turn],
    asksOnQuit: () => false,
    ask: async (request) => {
      asked.push(request)

      return { id: request.id, quit: false }
    },
  })

  expect(quit).toBe(false)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.turns).toEqual([turn])
  expect(asked[0]?.id).toMatch(/\S/)
})

for (const restarting of [false, true]) {
  test(`running turns are asked about even with idle prompts disabled (restart=${restarting})`, async () => {
    const asked: DesktopQuitRequest[] = []
    const options = {
      withoutAsking: false,
      restarting,
      turns: [turn, { id: "turn-2", text: "Review the diff", startedAt: 2 }],
      asksOnQuit: () => false,
      ask: async (request: DesktopQuitRequest): Promise<DesktopQuitAnswer> => {
        asked.push(request)

        return { id: request.id, quit: asked.length > 1 }
      },
    }

    expect(await confirmQuit(options)).toBe(false)
    expect(await confirmQuit(options)).toBe(true)
    expect(asked).toHaveLength(2)
    expect(asked[1]?.turns).toHaveLength(2)
    expect(asked[0]?.id).not.toBe(asked[1]?.id)
  })
}

for (const scenario of [
  { name: "idle update restart", restarting: true, withoutAsking: false, turns: [], asks: true },
  {
    name: "idle quit with prompts disabled",
    restarting: false,
    withoutAsking: false,
    turns: [],
    asks: false,
  },
  {
    name: "system shutdown during running turns",
    restarting: false,
    withoutAsking: true,
    turns: [turn],
    asks: true,
  },
]) {
  test(`${scenario.name} does not ask`, async () => {
    const quit = await confirmQuit({
      withoutAsking: scenario.withoutAsking,
      restarting: scenario.restarting,
      turns: scenario.turns,
      asksOnQuit: () => scenario.asks,
      ask: () => {
        throw new Error("This quit must not ask")
      },
    })

    expect(quit).toBe(true)
  })
}

for (const quit of [false, true]) {
  test(`an idle quit follows the answer (quit=${quit})`, async () => {
    const answer = await confirmQuit({
      withoutAsking: false,
      restarting: false,
      turns: [],
      asksOnQuit: () => true,
      ask: async (request) => ({ id: request.id, quit }),
    })

    expect(answer).toBe(quit)
  })
}

test("a quit with no page to ask goes ahead instead of leaving the app stuck", async () => {
  const quit = await confirmQuit({
    withoutAsking: false,
    restarting: false,
    turns: [turn],
    asksOnQuit: () => true,
    ask: async () => null,
  })

  expect(quit).toBe(true)
})
