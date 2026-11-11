import "../../../tests/browser"
import { afterEach, beforeEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { useVisibleLoop } from "./use-visible-loop"

const originalAnimation = {
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
  IntersectionObserver: globalThis.IntersectionObserver,
}

const frames = new Map<number, FrameRequestCallback>()

const observers = new Set<(entries: { isIntersecting: boolean }[]) => void>()

let sequence = 0

beforeEach(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
  Object.assign(globalThis, {
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++sequence, callback)

      return sequence
    },
    cancelAnimationFrame: (id: number) => {
      frames.delete(id)
    },
    IntersectionObserver: class {
      constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {
        observers.add(callback)
      }
      observe() {
        this.callback([{ isIntersecting: true }])
      }
      disconnect() {
        observers.delete(this.callback)
      }
    },
  })
})

afterEach(() => {
  cleanup()
  frames.clear()
  observers.clear()
  Object.assign(globalThis, originalAnimation)
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
})

function tick(now: number) {
  const callbacks = [...frames.values()]

  frames.clear()
  act(() => {
    for (const callback of callbacks) callback(now)
  })
}

test("positive fps cap draws the first frame then advances instead of starving forever", () => {
  const times: number[] = []

  const ref = { current: document.createElement("div") }

  renderHook(() =>
    useVisibleLoop(
      ref,
      (dt) => {
        times.push(dt)
      },
      { fpsCap: 10 },
    ),
  )
  tick(1000)
  tick(1050)
  tick(1100)
  expect(times).toEqual([0, 0.1])
})

test("offscreen and hidden loops cancel RAF and resume without a large time jump", () => {
  const times: number[] = []

  const ref = { current: document.createElement("div") }

  renderHook(() =>
    useVisibleLoop(ref, (dt) => {
      times.push(dt)
    }),
  )
  tick(1000)
  act(() => {
    for (const observer of observers) observer([{ isIntersecting: false }])
  })
  expect(frames.size).toBe(0)
  act(() => {
    for (const observer of observers) observer([{ isIntersecting: true }])
  })
  tick(9000)
  expect(times).toEqual([0, 0])
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
  document.dispatchEvent(new window.Event("visibilitychange"))
  expect(frames.size).toBe(0)
})

test("settled idle and static reduced-motion frames sleep until woken, keeping one observer", () => {
  let draws = 0

  let observersMade = 0

  const Observer = globalThis.IntersectionObserver

  globalThis.IntersectionObserver = class extends Observer {
    constructor(callback: IntersectionObserverCallback) {
      super(callback)
      observersMade += 1
    }
  }

  const ref = { current: document.createElement("div") }

  // A new frame closure every render, as a component passes one.
  const { result, rerender, unmount } = renderHook(
    (_props: { revision: number }) =>
      useVisibleLoop(
        ref,
        () => {
          draws += 1

          return false
        },
        { fpsCap: 10 },
      ),
    { initialProps: { revision: 1 } },
  )

  tick(1000)
  expect(draws).toBe(1)
  expect(frames.size).toBe(0)
  rerender({ revision: 2 })
  expect(frames.size).toBe(0)
  act(() => result.current())
  tick(2000)
  expect(observersMade).toBe(1)
  expect(draws).toBe(2)
  expect(frames.size).toBe(0)
  unmount()
  expect(observers.size).toBe(0)
})
