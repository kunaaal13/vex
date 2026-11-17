import { afterEach, expect, mock, test } from "bun:test"

import { GREETING_ANSWER_KEYS } from "@vex/core/engines/jev-questions"

import { classifyGreetingContext } from "./greeting-context"
import { TypeSafeError } from "./typesafe-client"

const KEY = "sk-live-1234567890abcdef"
const TEXT = "help me plan the release notes"

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/** Reply once with answers, then fail loudly if called again. */
function mockAnswer(answers: unknown) {
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> =>
    Promise.resolve(new Response("unexpected request", { status: 500 })),
  )

  fn.mockImplementationOnce(() => Promise.resolve(jsonResponse({ answers })))
  globalThis.fetch = fn as unknown as typeof fetch

  return fn
}

function answer(focus: string, noul: number) {
  return {
    focus: { type: "choice", choice: focus },
    sensitive: { type: "noul", noul },
  }
}

async function catchFailure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }

  return undefined
}

test("high noul maps to gentle true and keeps the focus", async () => {
  mockAnswer(answer("planning", 0.9))

  const result = await classifyGreetingContext(KEY, TEXT)

  expect(result).toEqual({ focus: "planning", gentle: true })
})

test("noul 0.59 maps to gentle false", async () => {
  mockAnswer(answer("research", 0.59))

  const result = await classifyGreetingContext(KEY, TEXT)

  expect(result).toEqual({ focus: "research", gentle: false })
})

test("noul at exactly 0.6 maps to gentle true", async () => {
  mockAnswer(answer("research", 0.6))

  expect(await classifyGreetingContext(KEY, TEXT)).toEqual({ focus: "research", gentle: true })
})

test("a bad focus enum throws a validation TypeSafeError", async () => {
  mockAnswer(answer("singing", 0.9))

  const caught = await catchFailure(() => classifyGreetingContext(KEY, TEXT))

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("validation")
  expect(failure.detail).toContain("focus")
})

test("a 401 throws a bad-key TypeSafeError", async () => {
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> =>
    Promise.resolve(new Response("invalid key", { status: 401 })),
  )

  globalThis.fetch = fn as unknown as typeof fetch

  const caught = await catchFailure(() => classifyGreetingContext(KEY, TEXT))

  expect(caught).toBeInstanceOf(TypeSafeError)
  const failure = caught as TypeSafeError

  expect(failure.code).toBe("bad-key")
  expect(failure.status).toBe(401)
  expect(fn).toHaveBeenCalledTimes(1)
})

test("request body has model, state.request and exactly the two question keys", async () => {
  const fn = mockAnswer(answer("writing", 0.8))

  await classifyGreetingContext(KEY, TEXT)

  expect(fn).toHaveBeenCalledTimes(1)
  const call = fn.mock.calls[0] as unknown as [string, RequestInit]
  const body = JSON.parse(call[1].body as string)

  expect(body.model).toBe("jev-latest")
  expect(body.state).toEqual({ request: TEXT })
  expect(Object.keys(body.questions).sort()).toEqual([...GREETING_ANSWER_KEYS].sort())
})

test("no log line contains the API key", async () => {
  mockAnswer(answer("writing", 0.8))
  const logs: string[] = []

  await classifyGreetingContext(KEY, TEXT, (line) => logs.push(line))

  expect(logs.length).toBeGreaterThan(0)

  for (const line of logs) expect(line.includes(KEY)).toBe(false)
})
