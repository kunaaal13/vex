import { afterEach, expect, test } from "bun:test"

import { cleanup, screen } from "@testing-library/react"
import { useRef } from "react"

import { renderPage } from "@/tests/app-harness"

import { usePinJump } from "./use-pin-jump"

afterEach(cleanup)

/** A chat holding no row for the pin at seq 99, whose outline does not list it either. */
function MissingPin({
  outlineComplete,
  onOutline,
}: {
  outlineComplete: boolean
  onOutline: () => void
}) {
  const scroller = useRef<HTMLElement>(null)
  const jump = usePinJump({
    at: 99,
    botId: 1,
    threadId: 1,
    scroller,
    release: () => undefined,
    messages: [],
    loading: false,
    loadingEarlier: false,
    turnOf: () => null,
    outlineComplete,
    loadOutline: onOutline,
    loadThrough: async () => true,
    cancelHistory: () => undefined,
  })

  return <section ref={scroller}>{jump.failed ? "Pin failed" : "Finding pin"}</section>
}

test("a pin waits for the outline while it is still loading", async () => {
  let reads = 0

  await renderPage(() => <MissingPin outlineComplete={false} onOutline={() => (reads += 1)} />)

  expect(screen.getByText("Finding pin")).toBeDefined()
  expect(reads).toBeGreaterThan(0)
})

test("a pin the complete outline does not list fails instead of waiting forever", async () => {
  await renderPage(() => <MissingPin outlineComplete onOutline={() => undefined} />)

  expect(await screen.findByText("Pin failed")).toBeDefined()
})
