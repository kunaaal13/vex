import { describe, expect, test } from "bun:test"

import type { ModelFacts } from "@vex/core/engines/models-schema"

import { effortOptions, splitEffort } from "./effort"
import { groupModels } from "./model-groups"

describe("API effort", () => {
  test("a level rides on the model id and becomes the provider's option", () => {
    expect(splitEffort("gpt-6.1-sol[high]")).toEqual({ model: "gpt-6.1-sol", effort: "high" })
    expect(splitEffort("claude-opus")).toEqual({ model: "claude-opus", effort: null })
    expect(effortOptions("openai", "high")).toEqual({ openai: { reasoningEffort: "high" } })
    expect(effortOptions("openrouter", "low")).toEqual({ openai: { reasoningEffort: "low" } })
    expect(effortOptions("anthropic", "max")).toEqual({ anthropic: { effort: "max" } })
    expect(effortOptions("google", "low")).toEqual({
      google: { thinkingConfig: { thinkingLevel: "low" } },
    })
  })

  test("unknown levels and Workers AI keep the model's default", () => {
    expect(effortOptions("google", "max")).toBeUndefined()
    expect(effortOptions(null, "high")).toBeUndefined()
    expect(effortOptions("openai", null)).toBeUndefined()
  })

  test("API pickers offer a model's levels from its facts", () => {
    const facts: ModelFacts = {
      context: 200_000,
      maxOutput: 32_000,
      input: { image: false, pdf: false, audio: false, video: false },
      toolCall: true,
      reasoning: true,
      efforts: ["low", "high"],
      price: { kind: "unknown" },
    }

    const models = [{ id: "o9", label: "o9", facts }]

    expect(groupModels(models, true)[0]?.levels).toEqual([
      { level: "low", modelId: "o9[low]" },
      { level: "high", modelId: "o9[high]" },
    ])
    expect(groupModels(models)[0]?.levels).toEqual([])
  })
})
