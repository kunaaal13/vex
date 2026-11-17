import { afterEach, expect, test } from "bun:test"

import { act, cleanup, renderHook } from "@testing-library/react"

import { useTheme } from "./use-theme"

/** The window's own media queries, put back after each stub so no later test file inherits one that always matches. */
const browserMatchMedia = window.matchMedia

/** A media query list that always reports dark. */
class DarkMediaQuery extends EventTarget implements MediaQueryList {
  readonly matches = true
  onchange: MediaQueryList["onchange"] = null

  constructor(readonly media: string) {
    super()
  }

  addListener() {}

  removeListener() {}
}

/** A media query that reports dark and lets the test fire its change event. */
function darkOs() {
  const lists: DarkMediaQuery[] = []

  window.matchMedia = (query: string) => {
    const list = new DarkMediaQuery(query)

    lists.push(list)

    return list
  }

  return { change: () => lists.forEach((list) => list.dispatchEvent(new Event("change"))) }
}

afterEach(() => {
  cleanup()
  window.matchMedia = browserMatchMedia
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
