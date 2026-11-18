import { describe, expect, test } from "bun:test"

import { ApiKeyProvider, ApiKeySummary, RemoveApiKeyInput, SetApiKeyInput } from "./key-schema"

describe("a stored key's provider", () => {
  test("an unknown provider is refused, never defaulted to a known one", () => {
    expect(ApiKeyProvider.safeParse("nope").success).toBe(false)
    expect(ApiKeyProvider.safeParse("").success).toBe(false)
    expect(ApiKeySummary.safeParse({ provider: "nope", last4: "alue", addedAt: 1 }).success).toBe(
      false,
    )
    // A row written by a build that knew another provider cannot be read back as one of ours.
    expect(
      SetApiKeyInput.safeParse({ provider: "nope", key: "sk-test-secret-value" }).success,
    ).toBe(false)
    expect(RemoveApiKeyInput.safeParse({ provider: "nope" }).success).toBe(false)
  })

  test("every provider a preset sends a key to is storable", () => {
    for (const provider of ["groq", "xai", "deepseek", "moonshot", "together", "fireworks"]) {
      expect(SetApiKeyInput.safeParse({ provider, key: "sk-test-secret-value" }).success).toBe(true)
    }

    expect(SetApiKeyInput.safeParse({ provider: "mistral", key: "short" }).success).toBe(false)
  })
})
