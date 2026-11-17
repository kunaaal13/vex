import { expect, test } from "bun:test"

import type { MessageBoxOptions } from "electron"

import { confirmQuit } from "./quit-confirmation"

const noPrompt = () => {
  throw new Error("This quit must not prompt")
}

for (const withoutAsking of [false, true]) {
  test(`a quit with nothing running quits without asking (withoutAsking=${withoutAsking})`, async () => {
    const quit = await confirmQuit({
      withoutAsking,
      activeTurns: 0,
      showMessageBox: noPrompt,
    })

    expect(quit).toBe(true)
  })
}

test("a running turn asks, and keeping it running calls the quit off", async () => {
  const prompts: MessageBoxOptions[] = []
  const quit = await confirmQuit({
    withoutAsking: false,
    activeTurns: 1,
    showMessageBox: async (options) => {
      prompts.push(options)

      return { response: 1, checkboxChecked: false }
    },
  })

  expect(quit).toBe(false)
  expect(prompts).toEqual([
    {
      type: "warning",
      buttons: ["Quit", "Keep running"],
      defaultId: 1,
      cancelId: 1,
      message: "A bot is working on this computer.",
      detail: "Quitting stops their turns. Keep Vex running to let them finish.",
    },
  ])
})

test("a running turn still quits when the person says so, and counts several", async () => {
  const prompts: MessageBoxOptions[] = []
  const quit = await confirmQuit({
    withoutAsking: false,
    activeTurns: 3,
    showMessageBox: async (options) => {
      prompts.push(options)

      return { response: 0, checkboxChecked: false }
    },
  })

  expect(quit).toBe(true)
  expect(prompts[0]?.message).toBe("3 bots are working on this computer.")
})

test("a terminal's quit or a system shutdown asks nothing, even with turns running", async () => {
  const quit = await confirmQuit({
    withoutAsking: true,
    activeTurns: 2,
    showMessageBox: noPrompt,
  })

  expect(quit).toBe(true)
})
