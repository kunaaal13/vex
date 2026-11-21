import { afterEach, expect, test } from "bun:test"

import { act, cleanup, render } from "@testing-library/react"
import { VIEW_METHODS } from "@vex/core/attachments/html-view-schema"

import { HtmlViews } from "./html-views"

const VIEW = { title: "Chart", html: "<p>Hi</p>" }
const browserOpen = window.open
const activation = Object.getOwnPropertyDescriptor(navigator, "userActivation")

afterEach(() => {
  cleanup()
  window.open = browserOpen

  if (activation) Object.defineProperty(navigator, "userActivation", activation)
  else Reflect.deleteProperty(navigator, "userActivation")
})

/** Stubs `window.open` and the page's user activation, and records what was opened. */
function openedLinks(active: boolean) {
  const opened: string[] = []

  window.open = (url) => {
    opened.push(String(url))

    return null
  }

  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: { isActive: active, hasBeenActive: active },
  })

  return opened
}

/**
 * The view's frame, focused, with a stand-in for the window inside it: the test DOM loads no
 * frame page, so the frame has no window of its own.
 */
function renderView() {
  const view = render(<HtmlViews views={[VIEW]} />)
  const frame = view.container.querySelector("iframe")
  const inside = { postMessage: () => undefined }

  if (!frame) throw new Error("expected the view's frame")

  Object.defineProperty(frame, "contentWindow", { configurable: true, value: inside })
  frame.focus()

  return inside
}

/** A view frame's link request, as the frame page posts it, from `source`. */
function requestLink(source: object) {
  const data = {
    jsonrpc: "2.0",
    id: 1,
    method: VIEW_METHODS.openLink,
    params: { url: "https://example.com/" },
  }
  const event = new window.MessageEvent("message", { data })

  Object.defineProperty(event, "source", { value: source })
  act(() => {
    window.dispatchEvent(event)
  })
}

test("a link request from another window than the view's frame is ignored", () => {
  const opened = openedLinks(true)

  renderView()
  requestLink({ postMessage: () => undefined })
  expect(opened).toEqual([])
})

test("a view's link opens only right after the reader clicked into it", () => {
  const inside = renderView()
  // The view's script asked on its own: no click, nothing opens.
  const idle = openedLinks(false)

  requestLink(inside)
  expect(idle).toEqual([])

  const clicked = openedLinks(true)

  requestLink(inside)
  expect(clicked).toEqual(["https://example.com/"])
})
