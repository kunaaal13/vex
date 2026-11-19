import { hasKey, isFn } from "@vex/core/shared/guards"
import { Window } from "happy-dom"

const browser = new Window({ url: "http://localhost:3000" })

browser.document.write("<!DOCTYPE html><html><head></head><body></body></html>")

// Happy DOM does not implement compatMode; this fixture has a standards-mode doctype.
Object.defineProperty(browser.document, "compatMode", { value: "CSS1Compat" })

// Tests use React DOM, not a mocked dispatcher; each hook runs its real commit/cleanup effects.
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  navigator: browser.navigator,
  HTMLElement: browser.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})

/** Window methods UI libraries call as globals (router scroll restore, Base UI positioning). */
const WINDOW_METHODS = new Set([
  "scrollTo",
  "getComputedStyle",
  "matchMedia",
  "requestAnimationFrame",
  "cancelAnimationFrame",
])

/** Window objects UI libraries read as globals; Pierre's diff viewer registers its element on import. */
const WINDOW_OBJECTS = new Set(["customElements"])

type WindowKey = Extract<keyof Window, string>

/** Narrows an own property name of the fixture window to a key its type knows. */
const isWindowKey = (key: string): key is WindowKey => key in browser

/** Window methods keep their window as `this` when called as globals. */
const bound = (value: Window[WindowKey]) =>
  isFn(value) && !/^[A-Z]/.test(value.name) ? value.bind(browser) : value

// UI fixtures (inputs, Base UI dialogs) reach for DOM constructors such as Element and
// HTMLInputElement. Add the ones Bun lacks; keep Bun's own (fetch, Event, timers).
for (const key of Object.getOwnPropertyNames(browser)) {
  const wanted = /^[A-Z]/.test(key) || WINDOW_METHODS.has(key) || WINDOW_OBJECTS.has(key)

  if (wanted && !hasKey(globalThis, key) && isWindowKey(key)) {
    Object.defineProperty(globalThis, key, {
      value: bound(browser[key]),
      configurable: true,
      writable: true,
    })
  }
}
