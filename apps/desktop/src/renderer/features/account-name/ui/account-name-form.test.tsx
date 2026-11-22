import { afterEach, expect, test } from "bun:test"

import { cleanup } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

import { AccountNameForm, greetingName } from "./account-name-form"

afterEach(cleanup)

test("account name keeps its label, autocomplete and responsive compact input", async () => {
  const view = await renderPage(() => <AccountNameForm initialName="Alex" />)
  const input = view.getByRole("textbox", { name: "Display name" })

  expect(input.getAttribute("autocomplete")).toBe("name")
  expect(input.getAttribute("name")).toBe("name")
  expect(input.className).toContain("text-base")
  expect(input.className).toContain("sm:text-md")
  expect(view.getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(false)
})

test("legacy email identities are not shown as greeting names", () => {
  expect(greetingName("alex@example.com")).toBe("")
  expect(greetingName(" Alex ")).toBe("Alex")
})
