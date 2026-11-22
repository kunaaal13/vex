import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

import { PinToggle } from "./pin-toggle"

afterEach(cleanup)

test("pin state uses a neutral selected fill while keeping its label and toggle", async () => {
  let toggles = 0
  const view = render(<PinToggle pinned onToggle={() => toggles++} />)
  const unpin = screen.getByRole("button", { name: "Unpin message" })

  expect(unpin.getAttribute("aria-pressed")).toBe("true")
  expect(unpin.classList.contains("bg-secondary")).toBe(true)
  expect(unpin.classList.contains("text-brand")).toBe(false)
  fireEvent.click(unpin)
  expect(toggles).toBe(1)

  view.rerender(<PinToggle pinned={false} onToggle={() => toggles++} />)
  const pin = screen.getByRole("button", { name: "Pin message" })

  expect(pin.getAttribute("aria-pressed")).toBe("false")
  expect(pin.classList.contains("pointer-coarse:opacity-100")).toBe(true)
  await act(async () => pin.focus())
  expect(document.activeElement).toBe(pin)
  fireEvent.click(pin)
  expect(toggles).toBe(2)
})
