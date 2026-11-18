import { describe, expect, test } from "bun:test"

import { choiceKey, unsupportedModels } from "./model-gate"

const hubAnswering = (answer: (model: string) => Promise<boolean | null>) => {
  const asked: string[] = []

  return {
    asked,
    hub: {
      workersModelSupported: (input: { model: string }) => {
        asked.push(input.model)

        return answer(input.model)
      },
    },
  }
}

describe("the models a turn may not dispatch", () => {
  test("only an explicit no refuses a Workers AI choice, and the level is not part of the id", async () => {
    const { hub, asked } = hubAnswering(async (model) =>
      model === "@cf/bad/model" ? false : model === "@cf/good/model" ? true : null,
    )
    const refused = await unsupportedModels(hub, [
      { engineId: "workers-ai", model: "@cf/bad/model" },
      { engineId: "workers-ai", model: "@cf/good/model[high]" },
      { engineId: "workers-ai", model: "@cf/unknown/model" },
      { engineId: "anthropic", model: "claude-sonnet-5-5" },
    ])

    expect([...refused]).toEqual([choiceKey({ engineId: "workers-ai", model: "@cf/bad/model" })])
    expect(asked).toEqual(["@cf/bad/model", "@cf/good/model", "@cf/unknown/model"])
  })

  test("a hub that fails or never answers refuses nothing", async () => {
    const failing = hubAnswering(async () => {
      throw new Error("DO RPC failed")
    })
    const silent = hubAnswering(() => new Promise<boolean | null>(() => {}))
    const choices = [
      { engineId: "workers-ai", model: "@cf/one/model" },
      { engineId: "workers-ai", model: "@cf/two/model" },
    ]

    expect((await unsupportedModels(failing.hub, choices)).size).toBe(0)
    expect((await unsupportedModels(silent.hub, choices)).size).toBe(0)
  })
})
