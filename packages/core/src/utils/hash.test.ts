import { describe, expect, test } from "bun:test"

import { secretsMatch } from "./hash"

describe("secretsMatch", () => {
  test("matches only the exact secret", async () => {
    expect(await secretsMatch("open-sesame-for-the-beta", "open-sesame-for-the-beta")).toBe(true)
    expect(await secretsMatch("open-sesame-for-the-betb", "open-sesame-for-the-beta")).toBe(false)
  })

  test("a shorter or longer guess never matches a prefix", async () => {
    expect(await secretsMatch("open-sesame", "open-sesame-for-the-beta")).toBe(false)
    expect(await secretsMatch("open-sesame-for-the-beta ", "open-sesame-for-the-beta")).toBe(false)
  })

  test("two empty values match", async () => {
    expect(await secretsMatch("", "")).toBe(true)
  })
})
