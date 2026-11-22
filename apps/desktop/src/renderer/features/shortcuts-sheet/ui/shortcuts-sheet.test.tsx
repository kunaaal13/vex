import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { ShortcutsSheet } from "./shortcuts-sheet"

afterEach(cleanup)

test("shortcut help opens from the keyboard in a compact scroll-contained dialog", async () => {
  render(<ShortcutsSheet />)

  fireEvent.keyDown(document, { key: "/", ctrlKey: true })

  const dialog = await screen.findByRole("dialog")

  expect(screen.getByRole("heading", { name: "Keyboard shortcuts" }).className).toContain("text-xl")
  expect(dialog.className).toContain("rounded-xl")
  expect(dialog.className).toContain("shadow-none")
  expect(dialog.className).toContain("overscroll-contain")

  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Escape" })

  await waitFor(() => expect(dialog.hasAttribute("data-ending-style")).toBe(true))
})
