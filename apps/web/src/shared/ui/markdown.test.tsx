import "../../../tests/browser"
import { afterEach, expect, test } from "bun:test"

import { act, cleanup, render, waitFor } from "@testing-library/react"

import { Markdown } from "./markdown"

afterEach(cleanup)

test("plain markdown and literal prices retain their content without math rendering", () => {
  const view = render(<Markdown text="**Total:** $5 to $10" />)

  expect(view.container.textContent).toContain("Total: $5 to $10")
  expect(view.container.querySelector("strong")?.textContent).toBe("Total:")
  expect(view.container.querySelector(".katex")).toBeNull()
})

test("authored math renders through the lazy plugin pipeline", async () => {
  const container = document.createElement("div")

  await act(async () => {
    render(<Markdown text="Answer: $x^2$" />, { container })
  })
  await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull())
  expect(container.textContent).toContain("Answer:")
})

test("user text never interprets dollars as math", () => {
  const view = render(<Markdown variant="user" text="$x^2$" />)

  expect(view.container.textContent).toBe("$x^2$")
  expect(view.container.querySelector(".katex")).toBeNull()
})

test("a streaming reply that gains a dollar upgrades to math in place without remounting", async () => {
  const container = document.createElement("div")

  const view = render(<Markdown streaming text={"First paragraph.\n\nSecond"} />, { container })

  const first = container.querySelector("p")

  await act(async () => {
    view.rerender(<Markdown streaming text={"First paragraph.\n\nSecond $x^2$"} />)
  })
  await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull())
  expect(container.querySelector("p")).toBe(first)

  await act(async () => {
    view.rerender(<Markdown streaming text={"First paragraph.\n\nSecond, no math now"} />)
  })
  expect(container.querySelector("p")).toBe(first)
})
