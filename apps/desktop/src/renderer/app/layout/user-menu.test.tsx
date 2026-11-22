import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent, screen } from "@testing-library/react"

import { SidebarMenu, SidebarProvider } from "@/shared/ui/sidebar"
import { renderPage } from "@/tests/app-harness"

import { UserMenu } from "./user-menu"

afterEach(cleanup)

function AccountMenu() {
  return (
    <SidebarProvider>
      <SidebarMenu>
        <UserMenu
          user={{
            id: "alex",
            email: "alex@example.com",
            name: "Alex",
            role: "owner",
            onboarding: "complete",
          }}
          className="text-md"
        />
      </SidebarMenu>
    </SidebarProvider>
  )
}

test("account menu keeps identity and navigation while name editing uses the compact dialog", async () => {
  const view = await renderPage(AccountMenu)

  fireEvent.click(view.getByRole("button", { name: "Account menu for alex@example.com" }))

  const menu = await screen.findByRole("menu")

  expect(menu.className).toContain("shadow-none")
  expect(menu.className).toContain("rounded-xl")
  expect(screen.getByText("alex@example.com")).toBeDefined()
  expect(screen.getByRole("menuitem", { name: "Settings" }).getAttribute("href")).toBe("/settings")
  expect(screen.getByRole("menuitem", { name: "Account security" }).getAttribute("href")).toBe(
    "/settings/security",
  )

  fireEvent.click(screen.getByRole("menuitem", { name: "Edit name" }))

  const dialog = await screen.findByRole("dialog")

  expect(dialog.className).toContain("sm:max-w-sm")
  expect(dialog.className).toContain("shadow-none")
  expect(screen.getByRole("heading", { name: "Edit name" }).className).toContain("text-xl")
  expect(screen.getByRole("textbox", { name: "Display name" }).getAttribute("value")).toBe("Alex")
})
