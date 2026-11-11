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
