import { describe, expect, test } from "bun:test"

import { workersAiModels } from "./model-catalogs"

/** A trimmed capture of `env.AI.models({ task: "Text Generation" })` from 2026-11-18. */
const entry = (name: string, functionCalling?: unknown, task = "Text Generation") => ({
  name,
  task: { name: task },
  properties:
    functionCalling === undefined
      ? []
      : [{ property_id: "function_calling", value: functionCalling }],
})

const CAPTURE = [
  entry("@cf/openai/gpt-oss-120b", "true"),
  entry("@cf/meta/llama-3.3-70b-instruct-fp8-fast", "true"),
  entry("@cf/meta/llama-3.2-3b-instruct", "false"),
  entry("@cf/google/gemma-2b-it-lora", "true"),
  entry("@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"),
  entry("@cf/cloudflare/clef"),
  entry("@cf/baai/bge-m3", "true", "Text Embeddings"),
]

describe("Workers AI catalog", () => {
  test("offers only tool-calling chat models a turn can run on", () => {
    expect(workersAiModels(CAPTURE).map((model) => model.id)).toEqual([
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/openai/gpt-oss-120b",
    ])
  })

  test("a flag that is absent or false keeps the model out, and a boolean true keeps it in", () => {
    const ids = workersAiModels([
      entry("@cf/absent"),
      entry("@cf/false", "false"),
      entry("@cf/boolean", true),
    ]).map((model) => model.id)

    expect(ids).toEqual(["@cf/boolean"])
  })
})
