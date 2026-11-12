import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { useTheme } from "./use-theme"

/** A media query that reports dark and lets the test fire its change event. */
function darkOs() {
  const listeners = new Set<() => void>()

  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })) as unknown as typeof window.matchMedia

  return { change: () => listeners.forEach((listener) => listener()) }
}

afterEach(() => {
  cleanup()
})

test("light picked in one place stays light everywhere, even when the OS scheme flips", () => {
  const os = darkOs()
  const menu = renderHook(() => useTheme())
  const settings = renderHook(() => useTheme())

  act(() => settings.result.current.setTheme("light"))
  // Forcing light flips the window's prefers-color-scheme; nobody may switch back to the OS's dark.
  act(() => os.change())

  expect(menu.result.current.theme).toBe("light")
  expect(document.documentElement.classList.contains("light")).toBe(true)
  expect(document.documentElement.classList.contains("dark")).toBe(false)
})
