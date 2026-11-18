import { describe, expect, test } from "bun:test"

import { presetFor } from "@vex/core/engines/presets"

import { checkCustomKey, checkKey } from "./model-lists"

/** Answers every request with `status`, and records the URLs and headers it was asked for. */
function stubFetch(status: number) {
  const calls: { url: string; headers: Record<string, string> }[] = []

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: input instanceof Request ? input.url : String(input),
      headers: { ...(init?.headers as Record<string, string>) },
    })

    return new Response(null, { status })
  }) as typeof fetch

  return calls
}

const realFetch = globalThis.fetch

describe("proving a key", () => {
  test("a 401 from the preset's own path refuses the key", async () => {
    const calls = stubFetch(401)

    try {
      expect(await checkKey("groq", "sk-test-secret-value")).toBe("Groq rejected this key")
      expect(calls[0]?.url).toBe(`${presetFor("groq")?.baseUrl}/models`)
      expect(calls[0]?.headers.Authorization).toBe("Bearer sk-test-secret-value")
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test("a 403 may be a scoped key, so the key is kept", async () => {
    stubFetch(403)

    try {
      expect(await checkKey("groq", "sk-test-secret-value")).toBeNull()
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test("a custom key is proved at its own URL and nowhere else", async () => {
    const calls = stubFetch(401)

    try {
      expect(await checkCustomKey("https://api.example.com/v1", "sk-test-secret-value")).toBe(
        "The endpoint rejected this key",
      )
      expect(calls.map((call) => call.url)).toEqual(["https://api.example.com/v1/models"])
    } finally {
      globalThis.fetch = realFetch
    }
  })

  test("a provider that cannot be asked keeps the key", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("network down")
    }) as unknown as typeof fetch

    try {
      expect(await checkKey("groq", "sk-test-secret-value")).toBeNull()
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
