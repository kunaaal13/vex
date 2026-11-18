import { describe, expect, test } from "bun:test"

import { clampProbability, createGuard, GuardError } from "./guard"
import { createHttpGuardRuntime } from "./guard-http"

/** The message a rejected promise carried, so a test can assert on it without a matcher chain. */
async function rejectionOf(run: Promise<unknown>): Promise<string> {
  try {
    await run
  } catch (cause) {
    return cause instanceof Error ? cause.message : String(cause)
  }

  return "the promise resolved"
}

describe("guard contract", () => {
  test("clamps scores into a probability and rejects nonsense", () => {
    expect(clampProbability(1.4)).toBe(1)
    expect(clampProbability(-0.2)).toBe(0)
    expect(() => clampProbability(Number.NaN)).toThrow(GuardError)
  })

  test("fails closed when no runtime is configured", async () => {
    const guard = createGuard(null)
    const message = await rejectionOf(guard.review("prompt"))

    expect(message).toBe("No auto-200m-2 runtime is configured")
  })

  test("turns a timeout into an error instead of a verdict", async () => {
    const guard = createGuard(
      {
        score: (_prompt, signal) =>
          new Promise((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
          }),
      },
      { timeoutMs: 5 },
    )

    expect(await rejectionOf(guard.review("prompt"))).toContain("did not answer within 5 ms")
  })

  test("a runtime that ignores the signal still loses the deadline race", async () => {
    const guard = createGuard(
      {
        score: async () => {
          await new Promise((resolve) => setTimeout(resolve, 100))

          return { pDeny: 0.9 }
        },
      },
      { timeoutMs: 5 },
    )

    expect(await rejectionOf(guard.review("prompt"))).toContain("did not answer within 5 ms")
  })

  test("passes a verdict through and clamps it", async () => {
    const guard = createGuard({ score: async () => ({ pDeny: 2 }) })

    expect(await guard.review("prompt")).toEqual({ pDeny: 1 })
  })
})

describe("HTTP runtime", () => {
  test("sends the prompt and token, and surfaces a non-2xx status", async () => {
    const seen: { value: { url: string; init: RequestInit } | null } = { value: null }

    const runtime = createHttpGuardRuntime({
      url: "http://127.0.0.1:8787/review",
      token: "t",
      fetchFn: async (url, init) => {
        seen.value = { url, init }

        return Response.json({ pDeny: 0.42 })
      },
    })

    expect(await runtime.score("hello")).toEqual({ pDeny: 0.42 })
    expect(seen.value?.init.headers).toMatchObject({ Authorization: "Bearer t" })
    expect(JSON.stringify(seen.value?.init.body)).toContain("hello")

    const failing = createHttpGuardRuntime({
      url: "http://127.0.0.1:8787/review",
      fetchFn: async () => new Response("no", { status: 503 }),
    })

    expect(await rejectionOf(failing.score("hello"))).toContain("503")
  })

  test("rejects a payload with no usable score", async () => {
    const runtime = createHttpGuardRuntime({
      url: "http://127.0.0.1:8787/review",
      fetchFn: async () => Response.json({ hello: "world" }),
    })

    expect(await rejectionOf(runtime.score("hello"))).toBe("Guard response had no usable score")
  })
})
