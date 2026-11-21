import { describe, expect, test } from "bun:test"

import { DEFAULT_ENGINE } from "./catalog"
import { toolCallingModels, workersAiModels } from "./model-catalogs"

/** Synthetic rows in the shape of `env.AI.models({ task: "Text Generation" })`; ids are invented. */
const entry = (name: string, functionCalling?: unknown, task = "Text Generation") => ({
  name,
  task: { name: task },
  properties:
    functionCalling === undefined
      ? [{ property_id: "context_window", value: "128000" }]
      : [{ property_id: "function_calling", value: functionCalling }],
})

/** A row with no metadata at all: what a trimmed catalog response looks like. */
const bare = (name: string) => ({ name, task: { name: "Text Generation" }, properties: [] })

const CAPTURE = [
  entry("@cf/example/base-chat", "true"),
  entry("@cf/example/unflagged"),
  entry("@cf/example/explicit-no", "false"),
  entry("@cf/example/adapter-lora", "true"),
  entry("@cf/example/embeddings", "true", "Text Embeddings"),
]

/** What the catalog makes of a model whose function-calling property holds `values`. */
const toolCallingFlag = (values: unknown[]) =>
  workersAiModels(values.map((value) => entry("@cf/example/model", value)))[0]?.toolCalling

describe("Workers AI catalog", () => {
  test("every chat model keeps its capability flag, so a stored row can answer for one", () => {
    expect(workersAiModels(CAPTURE).map(({ id, toolCalling }) => [id, toolCalling])).toEqual([
      ["@cf/example/base-chat", true],
      ["@cf/example/explicit-no", false],
      ["@cf/example/unflagged", false],
    ])
  })

  test("a model with no metadata at all stays unknown instead of becoming a no", () => {
    expect(workersAiModels([bare("@cf/example/bare")])[0]?.toolCalling).toBeUndefined()
    expect(toolCallingModels(workersAiModels([bare("@cf/example/bare")]))).toEqual([])
  })

  test("a recognized flag answers, and an unrecognized one is no evidence either way", () => {
    expect(toolCallingFlag([true])).toBe(true)
    expect(toolCallingFlag(["true"])).toBe(true)
    expect(toolCallingFlag([false])).toBe(false)
    expect(toolCallingFlag(["false"])).toBe(false)
    expect(toolCallingFlag([1])).toBeUndefined()
    expect(toolCallingFlag([["true"]])).toBeUndefined()
  })

  test("the model a new bot starts on is one the picker offers", () => {
    // A recorded catalog: Cloudflare dropping the flag on the default model would leave bot
    // creation and Vector on a model the turn gate refuses.
    const recorded = [
      entry("@cf/openai/gpt-oss-120b", "true"),
      entry("@cf/meta/llama-3.2-3b-instruct", "false"),
    ]

    expect(toolCallingModels(workersAiModels(recorded)).map((model) => model.id)).toContain(
      DEFAULT_ENGINE.defaultModel,
    )
  })

  test("the picker offers only models a turn can run on", () => {
    expect(toolCallingModels(workersAiModels(CAPTURE)).map((model) => model.id)).toEqual([
      "@cf/example/base-chat",
    ])
  })
})
