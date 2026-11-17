import { afterEach, expect, mock, test } from "bun:test"

import type { TypeSafeQuestion } from "@vex/core/engines/typesafe-question"
import { z } from "zod"

import { systemOne, TypeSafeError, type SystemOneOptions } from "./typesafe-client"

const KEY = "sk-live-1234567890abcdef"

const QUESTIONS: Record<string, TypeSafeQuestion> = {
  focus: {
    type: "choice",
    instructions: "What kind of work?",
    criteria: { writing: "Writing", other: "Other" },
  },
}

const Answer = z.object({
  focus: z.object({ type: z.literal("choice"), choice: z.string() }),
})

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  })
}

const goodBody = {
  model: "jev-latest",
  answers: { focus: { type: "choice", choice: "writing" } },
  usage: { input_tokens: 3 },
}

function mockFetch(...impls: Array<() => Promise<Response>>) {
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> =>
    Promise.resolve(new Response("unexpected request", { status: 500 })),
  )

  for (const impl of impls) fn.mockImplementationOnce(impl)

  globalThis.fetch = fn as unknown as typeof fetch

  return fn
}

function opts(log?: (line: string) => void) {
  const base = { apiKey: KEY, state: { text: "hello" }, questions: QUESTIONS, schema: Answer }

  return log ? { ...base, log } : base
}

function abortError(): Error {
  const error = new Error("The operation was aborted")

  error.name = "AbortError"

  return error
}

test("success returns only the parsed answers and posts the documented request", async () => {
  const fn = mockFetch(() => Promise.resolve(jsonResponse(goodBody)))
  const result = await systemOne(opts())

  expect(result).toEqual({ focus: { type: "choice", choice: "writing" } })
  expect(fn).toHaveBeenCalledTimes(1)
  const call = fn.mock.calls[0] as unknown as [string, RequestInit]

  expect(call[0]).toBe("https://api.typesafe.ai/v1/systemone")
  expect(call[1].method).toBe("POST")
  expect(JSON.parse(call[1].body as string)).toMatchObject({
    model: "jev-latest",
    state: { text: "hello" },
    questions: QUESTIONS,
  })
  expect((call[1].headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`)
})

test("401 throws non-retryable bad-key after exactly one call", async () => {
  const fn = mockFetch(() => Promise.resolve(new Response("invalid key", { status: 401 })))

  let caught: unknown

  try {
    await systemOne(opts())
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("bad-key")
  expect(failure.status).toBe(401)
  expect(failure.retryable).toBe(false)
  expect(failure.detail).toBe("HTTP 401")
  expect(failure.message).toContain("bad-key 401")
  expect(fn).toHaveBeenCalledTimes(1)
})

test("429 then 200 succeeds after two calls", async () => {
  const fn = mockFetch(
    () =>
      Promise.resolve(new Response("slow down", { status: 429, headers: { "Retry-After": "0" } })),
    () => Promise.resolve(jsonResponse(goodBody)),
  )
  const delays: string[] = []

  const result = await systemOne(opts((line) => delays.push(line)))

  expect(result).toEqual({ focus: { type: "choice", choice: "writing" } })
  expect(fn).toHaveBeenCalledTimes(2)
  expect(delays.some((line) => line.includes("status=429"))).toBe(true)
})

test("AbortError is a retryable timeout and stops after three attempts", async () => {
  const fn = mockFetch(
    () => Promise.reject(abortError()),
    () => Promise.reject(abortError()),
    () => Promise.reject(abortError()),
  )

  let caught: unknown

  try {
    await systemOne(opts())
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("timeout")
  expect(failure.retryable).toBe(true)
  expect(failure.status).toBeUndefined()
  expect(fn).toHaveBeenCalledTimes(3)
})

test("malformed answers report validation paths", async () => {
  const fn = mockFetch(() =>
    Promise.resolve(jsonResponse({ answers: { focus: { type: "choice" } } })),
  )

  let caught: unknown

  try {
    await systemOne(opts())
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("validation")
  expect(failure.retryable).toBe(false)
  expect(failure.detail).toContain("focus")
  expect(failure.detail).toBe("invalid answers at [focus.choice]")
  expect(fn).toHaveBeenCalledTimes(1)
})

test("log lines name the questions and never contain the API key", async () => {
  const fn = mockFetch(
    () => Promise.resolve(new Response("overloaded", { status: 529 })),
    () => Promise.resolve(jsonResponse(goodBody)),
  )
  const logs: string[] = []

  await systemOne(opts((line) => logs.push(line)))

  expect(fn).toHaveBeenCalledTimes(2)
  expect(logs.length).toBeGreaterThan(0)
  expect(logs[0]).toContain("focus")
  expect(logs.join("\n")).not.toContain(KEY.slice(-4))

  for (const line of logs) expect(line.includes(KEY)).toBe(false)
})

test("a key with embedded CRLF cannot forge extra log lines", async () => {
  const fn = mockFetch(() => Promise.resolve(jsonResponse(goodBody)))
  const logs: string[] = []
  const evilKey = "sk-live-ABCD\r\nWXYZ"

  await systemOne({ ...opts((line) => logs.push(line)), apiKey: evilKey })

  expect(fn).toHaveBeenCalledTimes(1)
  expect(logs.length).toBe(1)
  const line = logs[0] as string

  expect(line.includes("\r")).toBe(false)
  expect(line.includes("\n")).toBe(false)
  expect(line).not.toContain("WXYZ")
  expect(line.includes("ABCD")).toBe(false)
})

type HookedOpts = SystemOneOptions<z.infer<typeof Answer>>

function hookedOpts(hooks: Partial<HookedOpts>): HookedOpts {
  return { ...opts(), ...hooks }
}

const noWait = (): Promise<void> => Promise.resolve()

test("a body that never resolves hits the per-attempt deadline and times out", async () => {
  let textCalls = 0
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> => {
    textCalls++

    return Promise.resolve({
      ok: true,
      status: 200,
      text: () => new Promise<string>(() => {}),
    } as unknown as Response)
  })

  globalThis.fetch = fn as unknown as typeof fetch

  let caught: unknown

  const start = Date.now()

  try {
    await systemOne(hookedOpts({ timeoutMs: 15, sleep: noWait }))
  } catch (error) {
    caught = error
  }

  expect(Date.now() - start).toBeLessThan(2000)
  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("timeout")
  expect(failure.retryable).toBe(true)
  expect(failure.detail).toContain("timed out")
  expect(fn).toHaveBeenCalledTimes(3)
  expect(textCalls).toBe(3)
})

test("Retry-After seconds are honored instead of capped at MAX_WAIT_MS", async () => {
  const fn = mockFetch(
    () =>
      Promise.resolve(new Response("slow down", { status: 429, headers: { "Retry-After": "4" } })),
    () => Promise.resolve(jsonResponse(goodBody)),
  )
  const waits: number[] = []

  const result = await systemOne(
    hookedOpts({
      sleep: (ms) => {
        waits.push(ms)

        return Promise.resolve()
      },
    }),
  )

  expect(result).toEqual({ focus: { type: "choice", choice: "writing" } })
  expect(fn).toHaveBeenCalledTimes(2)
  expect(waits.length).toBe(1)
  expect(waits[0]).toBeGreaterThanOrEqual(4000)
  expect(waits[0]).toBeLessThan(4051)
})

test("caller abort during backoff ends promptly with a non-retryable network error", async () => {
  const controller = new AbortController()
  const fn = mockFetch(() => Promise.resolve(new Response("slow down", { status: 429 })))
  let slept = false

  const doSleep = (_ms: number, signal?: AbortSignal): Promise<void> => {
    slept = true
    controller.abort()

    return new Promise<void>((_resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason)

        return
      }
    })
  }

  let caught: unknown
  const start = Date.now()

  try {
    await systemOne(hookedOpts({ signal: controller.signal, sleep: doSleep }))
  } catch (error) {
    caught = error
  }

  expect(Date.now() - start).toBeLessThan(1000)
  expect(slept).toBe(true)
  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("network")
  expect(failure.retryable).toBe(false)
  expect(failure.detail).toBe("request aborted by caller")
  expect(fn).toHaveBeenCalledTimes(1)
})

test("a network failure omits the original error from diagnostics", async () => {
  const boom = new Error("socket boom")
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> => Promise.reject(boom))

  globalThis.fetch = fn as unknown as typeof fetch

  let caught: unknown

  try {
    await systemOne(hookedOpts({ sleep: noWait }))
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("network")
  expect(failure.retryable).toBe(true)
  expect(failure.detail).toBe("network request failed")
  expect(failure.cause).toBeUndefined()
  expect(fn).toHaveBeenCalledTimes(3)
})

test("default budget stops a long Retry-After after one attempt", async () => {
  const fn = mockFetch(
    () =>
      Promise.resolve(new Response("slow down", { status: 429, headers: { "Retry-After": "30" } })),
    () => Promise.resolve(jsonResponse(goodBody)),
  )
  let slept = false

  let caught: unknown

  try {
    await systemOne(
      hookedOpts({
        sleep: () => {
          slept = true

          return Promise.resolve()
        },
      }),
    )
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("http")
  expect(failure.status).toBe(429)
  expect(failure.retryable).toBe(true)
  expect(fn).toHaveBeenCalledTimes(1)
  expect(slept).toBe(false)
})

test("an explicit larger budgetMs allows the Retry-After sleep", async () => {
  const fn = mockFetch(
    () =>
      Promise.resolve(new Response("slow down", { status: 429, headers: { "Retry-After": "30" } })),
    () => Promise.resolve(jsonResponse(goodBody)),
  )
  const waits: number[] = []

  const result = await systemOne(
    hookedOpts({
      budgetMs: 40000,
      sleep: (ms) => {
        waits.push(ms)

        return Promise.resolve()
      },
    }),
  )

  expect(result).toEqual({ focus: { type: "choice", choice: "writing" } })
  expect(fn).toHaveBeenCalledTimes(2)
  expect(waits.length).toBe(1)
  expect(waits[0]).toBeGreaterThanOrEqual(30000)
})

test("a successful call within budget is unaffected", async () => {
  const fn = mockFetch(() => Promise.resolve(jsonResponse(goodBody)))
  let slept = false

  const result = await systemOne(
    hookedOpts({
      budgetMs: 1000,
      timeoutMs: 5000,
      sleep: () => {
        slept = true

        return Promise.resolve()
      },
    }),
  )

  expect(result).toEqual({ focus: { type: "choice", choice: "writing" } })
  expect(fn).toHaveBeenCalledTimes(1)
  expect(slept).toBe(false)
})

test("a small budget bounds the first stalled attempt", async () => {
  let textCalls = 0
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> => {
    textCalls++

    return Promise.resolve({
      ok: true,
      status: 200,
      text: () => new Promise<string>(() => {}),
    } as unknown as Response)
  })

  globalThis.fetch = fn as unknown as typeof fetch

  let caught: unknown
  const start = Date.now()

  try {
    await systemOne(hookedOpts({ budgetMs: 120 }))
  } catch (error) {
    caught = error
  }

  expect(Date.now() - start).toBeLessThan(800)
  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("timeout")
  expect(failure.detail).toContain("timed out")
  expect(fn).toHaveBeenCalledTimes(1)
  expect(textCalls).toBe(1)
})
