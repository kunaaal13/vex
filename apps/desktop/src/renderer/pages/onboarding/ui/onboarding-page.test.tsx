import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"

import type { SessionUser } from "@/shared/auth/session"
import { renderPage } from "@/tests/app-harness"

import { OnboardingPage } from "./onboarding-page"

afterEach(cleanup)

const user: SessionUser = {
  id: "account",
  email: "account@example.com",
  name: "Alex",
  role: null,
  onboarding: "pending",
}

test("onboarding keeps one quiet heading, an optional named field and existing exit actions", async () => {
  const view = await renderPage(() => <OnboardingPage user={user} />)
  const name = view.getByRole("textbox", { name: "Display name (optional)" })

  expect(view.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  expect(view.getByRole("heading").className).toContain("text-xl")
  const section = view.getByRole("region", { name: "Welcome to Vex" })

  expect(section.className).toContain("bg-background")
  expect(section.className).toContain("shadow-[0_0_40px_32px_var(--background)]")
  expect(section.className).not.toContain("border")
  expect(section.className).not.toContain("rounded")
  expect(name.getAttribute("autocomplete")).toBe("name")
  expect(name.getAttribute("maxlength")).toBe("80")
  expect(view.getByRole("button", { name: "Skip setup" })).toBeDefined()
  expect(view.getByRole("button", { name: "Finish later" })).toBeDefined()
})

test("an invalid name is associated with its field and advancing still preserves typed progress", async () => {
  const view = await renderPage(() => <OnboardingPage user={user} />)
  const name = view.getByRole("textbox", { name: "Display name (optional)" })

  fireEvent.change(name, { target: { value: "alex@example.com" } })
  const error = view.getByRole("alert")

  expect(name.getAttribute("aria-invalid")).toBe("true")
  expect(name.getAttribute("aria-describedby")).toBe(error.id)
  expect(view.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true)

  fireEvent.change(name, { target: { value: "Alexandra" } })
  fireEvent.click(view.getByRole("button", { name: "Continue" }))
  expect(view.getByRole("heading", { name: "Where should your bots run?" })).toBeDefined()
  expect(view.getByRole("button", { name: "Start with Vex Cloud" })).toBeDefined()
  expect(view.getByRole("button", { name: "Connect a computer" })).toBeDefined()
  fireEvent.click(view.getByRole("button", { name: "Back" }))
  expect(view.getByRole("textbox").getAttribute("value")).toBe("Alexandra")
})

test("returning to saved setup opens the account's saved step", async () => {
  const returning = { ...user, onboarding: "later", onboardingStep: "computer" } as const
  const view = await renderPage(() => <OnboardingPage user={returning} />)

  expect(view.queryByRole("textbox")).toBeNull()
  expect(view.getByRole("heading", { name: "Where should your bots run?" })).toBeDefined()
  fireEvent.click(view.getByRole("button", { name: "Back" }))
  expect(view.getByRole("textbox").getAttribute("value")).toBe("Alex")
})
