import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { useJustFinished } from "./use-just-finished"

interface TurnProps {
  busy: boolean
  ok: boolean
}

afterEach(cleanup)

const render = (initialProps: TurnProps) =>
  renderHook(({ busy, ok }: TurnProps) => useJustFinished(busy, ok, 30), { initialProps })

test("a turn that finishes well cheers, then stops after the wait", async () => {
  const { result, rerender } = render({ busy: true, ok: false })

  expect(result.current).toBe(false)
  rerender({ busy: false, ok: true })
  expect(result.current).toBe(true)
  await act(async () => {
    await Bun.sleep(60)
  })
  expect(result.current).toBe(false)
})

test("a failed turn never cheers", () => {
  const { result, rerender } = render({ busy: true, ok: false })

  rerender({ busy: false, ok: false })
  expect(result.current).toBe(false)
})

test("a new turn ends the cheer at once", () => {
  const { result, rerender } = render({ busy: true, ok: false })

  rerender({ busy: false, ok: true })
  expect(result.current).toBe(true)
  rerender({ busy: true, ok: true })
  expect(result.current).toBe(false)
})

test("an idle bot on mount does not cheer", () => {
  const { result } = render({ busy: false, ok: true })

  expect(result.current).toBe(false)
})
