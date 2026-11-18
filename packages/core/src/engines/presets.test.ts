import { describe, expect, test } from "bun:test"

import { parseCustomBaseUrl } from "./custom-provider"
import { PRESETS, presetFor, presetNeedsKey } from "./presets"

describe("provider presets", () => {
  test("every preset has one pinned https URL, except a loopback server", () => {
    for (const preset of PRESETS) {
      const url = new URL(preset.baseUrl)

      expect(url.username).toBe("")
      expect(url.search).toBe("")
      expect(preset.baseUrl.endsWith("/")).toBe(false)
      expect(preset.verified === "endpoint" || preset.verified === "documented").toBe(true)

      if (url.protocol === "https:") continue

      // Plain http only for a server on this machine, and parsing it as a custom URL agrees.
      expect(url.hostname).toBe("127.0.0.1")
      expect(preset.local).toBe(true)
      expect(parseCustomBaseUrl(preset.baseUrl).ok).toBe(true)
    }
  })

  test("preset ids are unique and one per provider", () => {
    const ids = PRESETS.map((preset) => preset.id)

    expect(new Set(ids).size).toBe(ids.length)
  })

  test("a loopback preset needs no key; a hosted one always does", () => {
    for (const preset of PRESETS) {
      expect(presetNeedsKey(preset.id)).toBe(!preset.local)
    }
  })

  test("a provider without a preset is not a preset key at all", () => {
    expect(presetFor("typesafe")).toBeUndefined()
    expect(presetFor("claude-auth")).toBeUndefined()
    expect(presetFor(null)).toBeUndefined()
    expect(presetFor("groq")?.baseUrl).toBe("https://api.groq.com/openai/v1")
  })

  test("only a public model list carries a separate key check", () => {
    for (const preset of PRESETS) {
      expect(preset.keyCheckPath !== undefined).toBe(preset.id === "openrouter")
    }
  })
})
