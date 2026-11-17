import { expect, test } from "bun:test"

import type { MessageBoxOptions } from "electron"

import { confirmQuit } from "./quit-confirmation"

test("an update restart warns about active turns and lets the user keep running", async () => {
  const prompts: MessageBoxOptions[] = []
  const quit = await confirmQuit({
    withoutAsking: false,
    restarting: true,
    activeTurns: 1,
    displayName: "Vex",
    asksOnQuit: () => false,
    stopAskingOnQuit: () => {},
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

for (const restarting of [false, true]) {
  test(`active turns require confirmation even with idle prompts disabled (restart=${restarting})`, async () => {
    const prompts: MessageBoxOptions[] = []
    const options = {
      withoutAsking: false,
      restarting,
      activeTurns: 2,
      displayName: "Vex",
      asksOnQuit: () => false,
      stopAskingOnQuit: () => {
        throw new Error("Active-turn warnings must not change the idle quit preference")
      },
      showMessageBox: async (prompt: MessageBoxOptions) => {
        prompts.push(prompt)

        return { response: prompts.length === 1 ? 1 : 0, checkboxChecked: true }
      },
    }

    expect(await confirmQuit(options)).toBe(false)
    expect(await confirmQuit(options)).toBe(true)
    expect(prompts).toHaveLength(2)
    expect(prompts[1]?.message).toBe("2 bots are working on this computer.")
    expect(prompts[1]?.type).toBe("warning")
  })
}

for (const scenario of [
  {
    name: "idle update restart",
    restarting: true,
    withoutAsking: false,
    activeTurns: 0,
    ask: true,
  },
  {
    name: "idle quit with prompts disabled",
    restarting: false,
    withoutAsking: false,
    activeTurns: 0,
    ask: false,
  },
  {
    name: "system shutdown during active turns",
    restarting: false,
    withoutAsking: true,
    activeTurns: 2,
    ask: true,
  },
]) {
  test(`${scenario.name} does not prompt`, async () => {
    const quit = await confirmQuit({
      ...scenario,
      displayName: "Vex",
      asksOnQuit: () => scenario.ask,
      stopAskingOnQuit: () => {},
      showMessageBox: () => {
        throw new Error("This quit must not prompt")
      },
    })

    expect(quit).toBe(true)
  })
}

for (const response of [0, 1]) {
  test(`ordinary idle quit preserves confirmation and preference behavior (response=${response})`, async () => {
    const prompts: MessageBoxOptions[] = []
    let asking = true
    const quit = await confirmQuit({
      withoutAsking: false,
      restarting: false,
      activeTurns: 0,
      displayName: "Vex",
      asksOnQuit: () => asking,
      stopAskingOnQuit: () => {
        asking = false
      },
      showMessageBox: async (options) => {
        prompts.push(options)

        return { response, checkboxChecked: true }
      },
    })

    expect(quit).toBe(response === 0)
    expect(asking).toBe(response !== 0)
    expect(prompts).toHaveLength(1)
    expect(prompts[0]?.message).toBe("Quit Vex?")
    expect(prompts[0]?.checkboxLabel).toBe("Don't ask again")
  })
}
