import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useRef } from "react"
import { createPortal } from "react-dom"

import { ROVING_ITEM, useRovingFocus } from "./use-roving-focus"

afterEach(cleanup)

function Inbox({ empty = false, disabled = false }: { empty?: boolean; disabled?: boolean }) {
  const list = useRef<HTMLDivElement>(null)

  useRovingFocus(list)

  return (
    <div ref={list}>
      <input aria-label="Filter inbox" />
      {!empty && (
        <>
          <button type="button" {...{ [ROVING_ITEM]: "" }} disabled={disabled}>
            First
          </button>
          <button type="button" {...{ [ROVING_ITEM]: "" }} disabled={disabled}>
            Second
          </button>
        </>
      )}
      {createPortal(
        <div role="menu">
          <button type="button" role="menuitem">
            Menu action
          </button>
        </div>,
        document.body,
      )}
    </div>
  )
}

function keydown(target: HTMLElement, key: string, options?: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })

  fireEvent(target, event)

  return event.defaultPrevented
}

test("j and k enter the inbox from the body and move focus in list order", () => {
  render(<Inbox />)
  const first = screen.getByRole("button", { name: "First" })
  const second = screen.getByRole("button", { name: "Second" })

  expect(document.activeElement === document.body).toBe(true)
  expect(keydown(document.body, "j")).toBe(true)
  expect(document.activeElement === first).toBe(true)
  expect(keydown(first, "j")).toBe(true)
  expect(document.activeElement === second).toBe(true)
  expect(keydown(second, "k")).toBe(true)
  expect(document.activeElement === first).toBe(true)
})

test("inbox movement does not claim focus from a portalled menu or text input", () => {
  render(<Inbox />)
  const menuItem = screen.getByRole("menuitem")
  const input = screen.getByRole("textbox")

  menuItem.focus()
  expect(keydown(menuItem, "j")).toBe(false)
  expect(document.activeElement === menuItem).toBe(true)
  input.focus()
  expect(keydown(input, "k")).toBe(false)
  expect(document.activeElement === input).toBe(true)
})

test("handled, composing, modified and arrow key events leave focus where it is", () => {
  render(<Inbox />)
  const first = screen.getByRole("button", { name: "First" })

  first.focus()
  const handled = new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true })

  handled.preventDefault()
  fireEvent(first, handled)
  expect(document.activeElement === first).toBe(true)

  expect(keydown(first, "j", { isComposing: true })).toBe(false)
  expect(keydown(first, "J", { shiftKey: true })).toBe(false)
  expect(keydown(first, "j", { altKey: true })).toBe(false)
  expect(keydown(first, "j", { metaKey: true })).toBe(false)
  expect(keydown(first, "k", { ctrlKey: true })).toBe(false)
  expect(keydown(first, "ArrowDown")).toBe(false)
  expect(document.activeElement === first).toBe(true)
})

test("j and k do not claim the event for an empty or disabled list", () => {
  const { rerender } = render(<Inbox empty />)

  expect(keydown(document.body, "j")).toBe(false)
  rerender(<Inbox disabled />)
  expect(keydown(document.body, "k")).toBe(false)
  expect(document.activeElement === document.body).toBe(true)
})
