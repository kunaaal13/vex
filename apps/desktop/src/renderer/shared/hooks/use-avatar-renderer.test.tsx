import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"
import { pickOrb, VECTOR_ORB } from "@vex/core/protocol/bot-avatars"

import { sculptureFrame } from "../lib/avatar-sculptures"
import { useAvatarRenderer } from "./use-avatar-renderer"

const originals = {
  requestAnimationFrame: globalThis.requestAnimationFrame,
  cancelAnimationFrame: globalThis.cancelAnimationFrame,
  IntersectionObserver: globalThis.IntersectionObserver,
}
const originalFocus = document.hasFocus.bind(document)
const noop = () => undefined

afterEach(() => {
  cleanup()
  Object.assign(globalThis, originals)
  document.hasFocus = originalFocus
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
})

test.each([
  ["Vector", VECTOR_ORB],
  ["Bloom", pickOrb("Bloom", "Content", [], undefined, undefined, "bloom")],
  ["Signal", pickOrb("Signal", "Data", [], undefined, undefined, "signal")],
] as const)(
  "%s retains its canvas and stops on visibility or motion changes",
  async (_name, avatar) => {
    const frames = new Map<number, FrameRequestCallback>()
    const observers = new Set<(entries: { isIntersecting: boolean }[]) => void>()
    let sequence = 0
    let draws = 0
    let dots: number[][] = []
    let focused = true

    document.hasFocus = () => focused
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
    Object.assign(globalThis, {
      requestAnimationFrame: (frame: FrameRequestCallback) => {
        frames.set(++sequence, frame)

        return sequence
      },
      cancelAnimationFrame: (handle: number) => {
        frames.delete(handle)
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
    const stock = { current: document.createElement("canvas") }
    const metal = { current: document.createElement("canvas") }

    Object.defineProperty(stock.current, "getContext", {
      value: () => ({
        setTransform: noop,
        clearRect: () => {
          draws++
          dots = []
        },
        beginPath: noop,
        arc: (...args: number[]) => dots.push(args),
        fill: noop,
      }),
    })
    const { rerender, unmount } = renderHook(
      ({ reduced, advanced, size }) =>
        useAvatarRenderer(stock, metal, { ...avatar }, size, "dark", advanced, reduced),
      { initialProps: { reduced: false, advanced: false, size: 28 } },
    )

    expect(draws).toBe(1)
    expect(stock.current.width).toBe(Math.round(28 * window.devicePixelRatio))
    expect(frames.size).toBe(1)
    rerender({ reduced: false, advanced: false, size: 28 })
    expect(draws).toBe(1)
    await act(async () => {
      for (const observer of observers) observer([{ isIntersecting: false }])
    })
    expect(frames.size).toBe(0)
    await act(async () => {
      for (const observer of observers) observer([{ isIntersecting: true }])
    })
    expect(frames.size).toBe(1)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    await act(async () => document.dispatchEvent(new window.Event("visibilitychange")))
    expect(frames.size).toBe(0)
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
    await act(async () => document.dispatchEvent(new window.Event("visibilitychange")))
    expect(frames.size).toBe(1)
    focused = false
    await act(async () => {
      window.dispatchEvent(new window.Event("blur"))
      await new Promise((resolve) => setTimeout(resolve, 1))
    })
    expect(frames.size).toBe(0)
    focused = true
    await act(async () => window.dispatchEvent(new window.Event("focus")))
    expect(frames.size).toBe(1)
    rerender({ reduced: true, advanced: true, size: 28 })
    expect(frames.size).toBe(0)
    expect(stock.current.width).toBe(Math.round(28 * window.devicePixelRatio))
    const canonical = dots

    expect(canonical.length).toBeGreaterThan(0)

    if ("sculpture" in avatar && avatar.sculpture) {
      const expected = sculptureFrame(avatar.sculpture).dots.map((dot) => [dot.x, dot.y, dot.r])

      expect(canonical.map((dot) => dot.slice(0, 3))).toEqual(expected)
    }

    for (const size of [16, 20, 40, 64, 88, 160]) {
      rerender({ reduced: true, advanced: false, size })
      expect(dots).toEqual(canonical)
      expect(stock.current.width).toBe(Math.round(size * window.devicePixelRatio))
    }

    unmount()
    expect(frames.size).toBe(0)
    expect(observers.size).toBe(0)
  },
)
