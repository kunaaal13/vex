import { afterEach, expect, test } from "bun:test"

import { cleanup, render } from "@testing-library/react"

import { WorkingStatus } from "./working-status"

afterEach(cleanup)

test("a working bot announces itself once, not on every tick", () => {
  const view = render(<WorkingStatus since={Date.now() - 65_000} />)

  expect(view.getByRole("status").textContent).toBe("Working")
})

test("the working word and the timer stay out of the live region", () => {
  const view = render(<WorkingStatus since={Date.now() - 65_000} />)
  const timer = view.container.querySelector(".tabular-nums")

  expect(timer?.textContent).toBe("1m 5s")
  expect(timer?.closest("[aria-live], [role='status'], output")).toBeNull()
})
