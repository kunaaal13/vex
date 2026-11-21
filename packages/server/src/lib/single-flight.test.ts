import { expect, test } from "bun:test"

import { singleFlight } from "./single-flight"

test("callers that overlap share one call, and a later caller starts a new one", async () => {
  const shared = singleFlight<number>()
  let calls = 0
  const resolvers: ((value: number) => void)[] = []
  const release = (value: number) => resolvers.shift()?.(value)
  const start = () => {
    calls += 1

    return new Promise<number>((resolve) => {
      resolvers.push(resolve)
    })
  }
  const first = shared("member", start)
  const second = shared("member", start)

  release(7)

  expect(await Promise.all([first, second])).toEqual([7, 7])
  expect(calls).toBe(1)

  const third = shared("member", start)

  release(8)

  expect(await third).toBe(8)
  expect(calls).toBe(2)
})

test("different keys and failures do not leak between callers", async () => {
  const shared = singleFlight<string>()
  const failed = shared("a", () => Promise.reject(new Error("down")))
  const other = shared("b", async () => "b")

  expect(failed).rejects.toThrow("down")
  expect(await other).toBe("b")
  await failed.catch(() => {})
  expect(await shared("a", async () => "again")).toBe("again")
})
