import { afterEach, expect, mock, test } from "bun:test"

import { ORB_ANSWER_KEYS } from "@vex/core/jev/questions"

import { chooseOrb } from "./orb-choice"
import { TypeSafeError } from "./typesafe-client"

const KEY = "sk-live-abcdef1234567890"

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

function goodAnswers(noul = 0.9) {
  return {
    family: { type: "choice", choice: "working" },
    finish: { type: "choice", choice: "silver" },
    variant: { type: "choice", choice: "balanced" },
    tint: { type: "choice", choice: "azure" },
    fits: { type: "noul", noul },
  }
}

function body(answers: unknown) {
  return { model: "jev-latest", answers }
}

function mockFetch(...impls: Array<() => Promise<Response>>) {
  const fn = mock((_input: unknown, _init?: unknown): Promise<Response> =>
    Promise.resolve(new Response("unexpected request", { status: 500 })),
  )

  for (const impl of impls) fn.mockImplementationOnce(impl)

  globalThis.fetch = fn as unknown as typeof fetch

  return fn
}

test("success returns all four choices", async () => {
  const fn = mockFetch(() => Promise.resolve(jsonResponse(body(goodAnswers()))))

  const result = await chooseOrb(KEY, "Scout", "Research assistant")

  expect(result).toEqual({
    family: "working",
    finish: "silver",
    variant: "balanced",
    tint: "azure",
  })
  expect(fn).toHaveBeenCalledTimes(1)
})

test("fits.noul below 0.5 returns null and still uses one fetch call", async () => {
  const fn = mockFetch(() => Promise.resolve(jsonResponse(body(goodAnswers(0.49)))))

  const result = await chooseOrb(KEY, "Scout", "Research assistant")

  expect(result).toBeNull()
  expect(fn).toHaveBeenCalledTimes(1)
})

test("fits.noul at exactly 0.5 is accepted", async () => {
  mockFetch(() => Promise.resolve(jsonResponse(body(goodAnswers(0.5)))))

  expect(await chooseOrb(KEY, "Scout", "Research assistant")).not.toBeNull()
})

test("a 401 propagates TypeSafeError with code bad-key", async () => {
  const fn = mockFetch(() => Promise.resolve(new Response("invalid key", { status: 401 })))

  let caught: unknown

  try {
    await chooseOrb(KEY, "Scout", "Research assistant")
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  expect((caught as TypeSafeError).code).toBe("bad-key")
  expect(fn).toHaveBeenCalledTimes(1)
})

test("a malformed answers payload throws a validation TypeSafeError", async () => {
  const answers = { ...goodAnswers(), tint: { type: "choice", choice: "not-a-tint" } }
  const fn = mockFetch(() => Promise.resolve(jsonResponse(body(answers))))

  let caught: unknown

  try {
    await chooseOrb(KEY, "Scout", "Research assistant")
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(TypeSafeError)
  expect((caught as TypeSafeError).code).toBe("validation")
  expect(fn).toHaveBeenCalledTimes(1)
})

test("request body has model jev-latest, state with name/role, and exactly five question keys", async () => {
  const role = "x".repeat(5000)
  const fn = mockFetch(() => Promise.resolve(jsonResponse(body(goodAnswers()))))

  await chooseOrb(KEY, "Scout", role)

  const call = fn.mock.calls[0] as unknown as [string, RequestInit]
  const parsed = JSON.parse(call[1].body as string)

  expect(parsed.model).toBe("jev-latest")
  expect(Object.keys(parsed.state).toSorted()).toEqual(["name", "role"])
  expect(parsed.state.name).toBe("Scout")
  expect(parsed.state.role).toHaveLength(2000)
  expect(Object.keys(parsed.questions).toSorted()).toEqual(ORB_ANSWER_KEYS.toSorted())
})

test("the API key never appears in any log line", async () => {
  const logs: string[] = []
  const fn = mockFetch(() => Promise.resolve(jsonResponse(body(goodAnswers()))))

  await chooseOrb(KEY, "Scout", "Research assistant", (line) => logs.push(line))

  expect(fn).toHaveBeenCalledTimes(1)
  expect(logs.length).toBeGreaterThan(0)

  for (const line of logs) expect(line.includes(KEY)).toBe(false)
})

test("a short budgetMs is forwarded and aborts a stalled request quickly", async () => {
  // A fetch that never settles: without a forwarded budget the default is 8000ms,
  // so only a passed-in 120ms budget can make this reject this fast.
  mockFetch(() => new Promise<Response>(() => {}))

  const started = Date.now()
  let caught: unknown

  try {
    await chooseOrb(KEY, "Scout", "Research assistant", undefined, 120)
  } catch (error) {
    caught = error
  }

  const elapsed = Date.now() - started

  expect(caught).toBeInstanceOf(TypeSafeError)
  expect((caught as TypeSafeError).code).toBe("timeout")
  expect(elapsed).toBeLessThan(2000)
})

for (const variant of ["bloom", "signal"]) {
  test(`Jev ${variant} answers survive choice validation`, async () => {
    const answers = { ...goodAnswers(), variant: { type: "choice", choice: variant } }

    mockFetch(() => Promise.resolve(jsonResponse(body(answers))))

    expect(await chooseOrb(KEY, "Ada", "member")).toMatchObject({ variant })
  })
}
