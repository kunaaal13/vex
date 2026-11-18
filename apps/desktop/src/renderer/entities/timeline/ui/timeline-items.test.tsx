import { afterEach, expect, test } from "bun:test"

import { cleanup, render } from "@testing-library/react"
import type { TurnTime } from "@vex/core/chat/turn-times"

// The timeline's diff renderer registers custom elements when it loads; Bun has no such global.
Object.assign(globalThis, { customElements: window.customElements })

const { ThinkingBubble, TurnFooter } = await import("./timeline-items")

afterEach(cleanup)

/** A turn that is still running: its footer shows the loader, the word and the timer. */
const running: TurnTime = {
  turnId: 1,
  startedAt: Date.now() - 65_000,
  endedAt: null,
  lastSeq: 3,
  failed: false,
}

test("a running turn's footer leaves the reply announcement to the chat page", () => {
  const view = render(<TurnFooter time={running} />)

  expect(view.container.querySelector(".tabular-nums")?.textContent).toBe("1m 5s")
  expect(view.queryByRole("status")).toBeNull()
})

test("the thinking bubble announces while a reply has not started", () => {
  const view = render(<ThinkingBubble reasoning="" status={false} />)

  expect(view.container.querySelector("output")?.textContent).toBe("Working")
  expect(view.container.querySelector(".tabular-nums")).toBeNull()
})

test("a thinking bubble with nothing to show and no announcement renders nothing", () => {
  const view = render(<ThinkingBubble reasoning="" status={false} announce={false} />)

  expect(view.container.innerHTML).toBe("")
})
