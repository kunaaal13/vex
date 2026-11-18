import { expect, test } from "bun:test"

import type { MessageBoxOptions } from "electron"

import { announceAlreadyRunning } from "./already-running"

test("a refusal says what happened and what to do next", async () => {
  const prompts: MessageBoxOptions[] = []

  await announceAlreadyRunning({
    displayName: "Vex",
    showMessageBox: async (options) => {
      prompts.push(options)

      return { response: 0, checkboxChecked: false }
    },
  })

  expect(prompts).toEqual([
    {
      type: "info",
      buttons: ["OK"],
      message: "Vex is already running.",
      detail:
        "Use the window that is already open, or quit it from its menu, then open this again.",
    },
  ])
})
