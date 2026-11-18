import { describe, expect, test } from "bun:test"

import { PresetProvider } from "@vex/core/vault/key-schema"

import { parseCustomBaseUrl } from "./custom-provider"
import { PRESETS, presetFor } from "./presets"

describe("provider presets", () => {
  test("every preset has one pinned https URL, except a loopback server", () => {
    for (const preset of PRESETS) {
      const url = new URL(preset.baseUrl)

      expect(url.username).toBe("")
      expect(url.search).toBe("")
      expect(preset.baseUrl.endsWith("/")).toBe(false)
      expect(preset.verified === "endpoint" || preset.verified === "documented").toBe(true)

      if (url.protocol === "https:") continue

      // Plain http only for a server on this machine, which a custom URL never accepts.
      expect(url.hostname).toBe("127.0.0.1")
      expect(preset.local).toBe(true)
      expect(parseCustomBaseUrl(preset.baseUrl).ok).toBe(false)
    }
  })

  test("preset ids are unique and one per provider", () => {
    const ids = PRESETS.map((preset) => preset.id)

    expect(new Set(ids).size).toBe(ids.length)
  })

  test("a provider without a preset is not a preset key at all", () => {
    expect(presetFor("typesafe")).toBeUndefined()
    expect(presetFor("claude-auth")).toBeUndefined()
    expect(presetFor(null)).toBeUndefined()
    expect(presetFor("groq")?.baseUrl).toBe("https://api.groq.com/openai/v1")
  })

  test("a separate key check stays a path on the preset's own host", () => {
    for (const preset of PRESETS) {
      if (preset.keyCheckPath === undefined) continue

      expect(preset.keyCheckPath.startsWith("/")).toBe(true)
      expect(preset.auth).not.toBe("none")
    }

    // Both list their models without a key, so neither can prove a key at /models.
    expect(presetFor("openrouter")?.keyCheckPath).toBeDefined()
    expect(presetFor("vercel-gateway")?.keyCheckPath).toBeDefined()
  })

  test("every provider that takes a key has its preset", () => {
    expect(PRESETS.map((preset) => preset.id).toSorted()).toEqual(PresetProvider.options.toSorted())
  })
})
