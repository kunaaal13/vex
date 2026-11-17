import { expect, test } from "bun:test"

import type { EngineDeps } from "../api/engine-deps"
import { generateNextPrompt } from "./next-prompt-gen"
import { generateRole } from "./role-gen"
import { generateSummary, workersAiText } from "./summary-gen"
import { generateTitle } from "./title-gen"

function workersAiFixture() {
  const calls: {
    model: string
    input: Parameters<Ai["run"]>[1]
    options: Parameters<Ai["run"]>[2]
  }[] = []

  // SAFETY: These generation calls use only Ai.run with returnRawResponse; the fixture supplies that binding boundary.
  const ai = {
    run(model: string, input: Parameters<Ai["run"]>[1], options: Parameters<Ai["run"]>[2]) {
      calls.push({ model, input, options })

      return Promise.resolve(
        Response.json({
          choices: [
            {
              message: { role: "assistant", content: "  Generated text\n" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }),
      )
    },
  } as Ai

  return { deps: { ai, gatewayId: "local-test" } satisfies EngineDeps, calls }
}

test("chat titles preserve model output and use the small model budget", async () => {
  const { deps, calls } = workersAiFixture()
  const text = await generateTitle(deps, "Name this chat")

  expect(text).toBe("  Generated text\n")
  expect(calls).toEqual([
    expect.objectContaining({
      model: "@cf/meta/llama-3.2-1b-instruct",
      input: { messages: [{ role: "user", content: "Name this chat" }], max_tokens: 30 },
      options: expect.objectContaining({
        gateway: expect.objectContaining({ id: "local-test", metadata: { purpose: "chat-title" } }),
      }),
    }),
  ])
})

for (const scenario of [
  {
    name: "role draft",
    generate: generateRole,
    model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    purpose: "bot-role",
    tokens: 900,
    output: "  Generated text\n",
  },
  {
    name: "compaction summary",
    generate: generateSummary,
    model: "@cf/openai/gpt-oss-120b",
    purpose: "chat-compaction",
    tokens: 1500,
    output: "Generated text",
  },
  {
    name: "purpose-labelled text",
    generate: (deps: EngineDeps, prompt: string) =>
      workersAiText(deps, prompt, { purpose: "memory", maxOutputTokens: 73 }),
    model: "@cf/openai/gpt-oss-120b",
    purpose: "memory",
    tokens: 73,
    output: "Generated text",
  },
  {
    name: "default next prompt",
    generate: (deps: EngineDeps, prompt: string) => generateNextPrompt(deps, prompt, null),
    model: "@cf/openai/gpt-oss-120b",
    purpose: "next-prompt",
    tokens: 600,
    output: "Generated text",
  },
]) {
  test(`${scenario.name} preserves its model, purpose, budget and whitespace contract`, async () => {
    const { deps, calls } = workersAiFixture()
    const text = await scenario.generate(deps, "Generate this")

    expect(text).toBe(scenario.output)
    expect(calls).toEqual([
      expect.objectContaining({
        model: scenario.model,
        input: {
          messages: [{ role: "user", content: "Generate this" }],
          max_tokens: scenario.tokens,
        },
        options: expect.objectContaining({
          returnRawResponse: true,
          gateway: { id: "local-test", metadata: { purpose: scenario.purpose } },
        }),
      }),
    ])
  })
}
