import { describe, expect, test } from "bun:test"

import { workersAiModels } from "./model-catalogs"

/** A trimmed capture of `env.AI.models({ task: "Text Generation" })` from 2026-11-18. */
const entry = (name: string, task = "Text Generation", functionCalling?: boolean) => ({
  name,
  task: { name: task },
  properties:
    functionCalling === undefined
      ? []
      : [{ property_id: "function_calling", value: functionCalling }],
})

const CAPTURE = [
  entry("@cf/openai/gpt-oss-120b", "Text Generation", true),
  entry("@cf/meta/llama-3.3-70b-instruct-fp8-fast", "Text Generation", true),
  entry("@cf/google/gemma-2b-it-lora", "Text Generation", true),
  entry("@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"),
  entry("@cf/qwen/qwq-32b"),
  entry("@cf/qwen/qwen2.5-coder-32b-instruct"),
  entry("@cf/meta/llama-guard-3-8b"),
  entry("@cf/cloudflare/clef"),
  entry("@cf/cloudflare/clairic"),
  entry("@cf/baai/bge-m3", "Text Embeddings", true),
]

describe("Workers AI catalog", () => {
  test("offers only tool-calling chat models a turn can run on", () => {
    expect(workersAiModels(CAPTURE).map((model) => model.id)).toEqual([
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/openai/gpt-oss-120b",
    ])
  })

  test("a model without the function-calling flag is not offered", () => {
    const ids = workersAiModels(CAPTURE).map((model) => model.id)

    for (const refused of [
      "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
      "@cf/qwen/qwq-32b",
      "@cf/cloudflare/clef",
    ]) {
      expect(ids).not.toContain(refused)
    }
  })
})
