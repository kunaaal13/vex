import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, waitFor } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

import { CopyButton } from "./copy-button"

afterEach(cleanup)

test("copy buttons default to icon-only presentation", async () => {
  const view = await renderPage(() => <CopyButton text="A reply" label="Copy reply" />)
  const button = view.getByRole("button", { name: "Copy reply" })

  expect(button.textContent).toBe("")
  expect(button.getAttribute("data-size")).toBe("icon-xs")
})

test("labeled copy buttons render real text and copied feedback", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  const writeText = mock(async (_text: string) => {})

  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  })

  try {
    const view = await renderPage(() => (
      <CopyButton text="A reply" label="Copy" presentation="label" />
    ))
    const button = view.getByRole("button", { name: "Copy" })

    expect(button.querySelector("span")?.textContent).toBe("Copy")
    expect(button.getAttribute("data-size")).toBe("xs")
    fireEvent.click(button)
    await waitFor(() => expect(button.getAttribute("aria-label")).toBe("Copied"))
    expect(button.querySelector("span")?.textContent).toBe("Copied")
    expect(writeText).toHaveBeenCalledWith("A reply")
    view.unmount()
  } finally {
    if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor)
    else Reflect.deleteProperty(navigator, "clipboard")
  }
})
