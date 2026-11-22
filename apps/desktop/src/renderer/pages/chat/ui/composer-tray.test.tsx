import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { Button } from "@/shared/ui/button"

import { ComposerTray } from "./composer-tray"

afterEach(cleanup)

test("a neutral composer tray keeps its label and action on an opaque theme surface", () => {
  let resumed = false

  render(
    <ComposerTray label="Queued messages">
      <p>Queue paused</p>
      <Button onClick={() => (resumed = true)}>Resume queue</Button>
    </ComposerTray>,
  )

  const tray = screen.getByRole("region", { name: "Queued messages" })
  const resume = screen.getByRole("button", { name: "Resume queue" })

  expect(tray.classList.contains("bg-composer-surface")).toBe(true)
  expect(tray.classList.contains("border-surface-border")).toBe(true)
  resume.focus()
  expect(document.activeElement).toBe(resume)
  fireEvent.click(resume)
  expect(resumed).toBe(true)
})

test("a warning tray retains its warning edge without a translucent reading surface", () => {
  render(
    <ComposerTray label="Usage limit" tone="warning" className="text-md">
      <p>Usage limit reached</p>
    </ComposerTray>,
  )

  const tray = screen.getByRole("region", { name: "Usage limit" })

  expect(tray.classList.contains("bg-composer-surface")).toBe(true)
  expect(tray.classList.contains("border-warning/30")).toBe(true)
  expect(tray.classList.contains("border-surface-border")).toBe(false)
  expect(tray.classList.contains("text-md")).toBe(true)
  expect(screen.getByText("Usage limit reached")).toBeDefined()
})
