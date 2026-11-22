import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"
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

test("a thinking bubble with nothing to show renders nothing", () => {
  const view = render(<ThinkingBubble reasoning="" status={false} />)

  expect(view.container.innerHTML).toBe("")
})

test("finished turns expose neutral text actions and preserve copy and branch", async () => {
  const branched: number[] = []
  const finished: TurnTime = { ...running, startedAt: 1000, endedAt: 66000 }
  const view = render(
    <TurnFooter
      time={finished}
      copyText="The completed reply"
      onBranch={(turnId) => branched.push(turnId)}
    />,
  )
  const copy = view.getByRole("button", { name: "Copy" })
  const branch = view.getByRole("button", { name: "Branch from here" })

  expect(view.getByText("Worked for 1m 5s")).toBeTruthy()
  expect(copy.querySelector("span")?.textContent).toBe("Copy")
  expect(copy.className).toContain("w-auto")
  expect(copy.className).not.toContain("opacity-0")
  expect(branch.textContent).toContain("Branch")
  expect(branch.className).toContain("focus-visible:focus-ring")
  fireEvent.click(branch)
  expect(branched).toEqual([running.turnId])
  fireEvent.click(copy)
  await waitFor(() => expect(view.getByRole("button", { name: "Copied" })).toBeTruthy())
  expect(await navigator.clipboard.readText()).toBe("The completed reply")
})

test("running turns do not expose finished-turn actions", () => {
  const view = render(
    <TurnFooter time={running} copyText="Partial reply" onBranch={() => undefined} />,
  )

  expect(view.queryByRole("button")).toBeNull()
})
