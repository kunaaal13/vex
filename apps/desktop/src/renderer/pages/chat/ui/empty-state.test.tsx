import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Bot } from "@vex/core/bots/schema"

import { EmptyState } from "./empty-state"

afterEach(cleanup)

const bot = Bot.parse({
  id: 1,
  name: "Research assistant",
  role: "Compare sources and summarize the evidence.",
  avatar: { kind: "orb", preset: "vector", finish: "stock" },
  engineId: "claude-code",
  model: "default",
  createdAt: 0,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  starterPrompts: ["Compare the available options"],
  kind: "bot",
})

test("the compact empty chat retains its identity, readable prompt and keyboard action", () => {
  let selected = ""

  render(<EmptyState bot={bot} projects={[]} onPrompt={(text) => (selected = text)} />)

  const heading = screen.getByRole("heading", { name: bot.name })
  const prompt = screen.getByRole("button", { name: "Compare the available options" })

  expect(heading.classList.contains("font-medium")).toBe(true)
  expect(heading.classList.contains("font-display")).toBe(false)
  expect(prompt.classList.contains("bg-card")).toBe(true)
  expect(prompt.classList.contains("rounded-xl")).toBe(true)
  expect(prompt.classList.contains("text-sm")).toBe(true)
  expect(prompt.classList.contains("focus-visible:focus-ring")).toBe(true)
  prompt.focus()
  expect(document.activeElement).toBe(prompt)
  fireEvent.click(prompt)
  expect(selected).toBe("Compare the available options")
})

test("Vector keeps the same heading voice and its own introduction", () => {
  render(<EmptyState bot={{ ...bot, kind: "vector" }} projects={[]} onPrompt={() => undefined} />)

  expect(screen.getByRole("heading").classList.contains("font-pixel")).toBe(false)
  expect(screen.getByText(/I set up Vex for you/)).toBeDefined()
})
