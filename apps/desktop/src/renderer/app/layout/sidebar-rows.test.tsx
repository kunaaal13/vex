import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import { useState } from "react"

import { Sidebar, SidebarMenuButton, SidebarProvider } from "@/shared/ui/sidebar"
import { renderPage } from "@/tests/app-harness"

import { RAIL } from "./sidebar-rows"

afterEach(cleanup)

const HOME_LINK = <a href="/" aria-label="Home" />

function CollapsibleRail() {
  const [open, setOpen] = useState(true)

  return (
    <SidebarProvider open={open} onOpenChange={setOpen}>
      <button onClick={() => setOpen(!open)}>Toggle rail</button>
      <Sidebar collapsible="icon">
        <SidebarMenuButton tooltip="Home" className={RAIL} render={HOME_LINK}>
          <span aria-hidden="true">Icon</span>
          <span>Home</span>
        </SidebarMenuButton>
      </Sidebar>
    </SidebarProvider>
  )
}

test("a collapsing rail keeps the same named row and fades its label in place", async () => {
  const view = await renderPage(CollapsibleRail)
  const row = view.getByRole("link", { name: "Home" })
  const rail = view.container.querySelector('[data-slot="sidebar"][data-state]')

  expect(rail?.getAttribute("data-state")).toBe("expanded")
  expect(row.className).toContain("[&>:not(:first-child)]:transition-[opacity,visibility]")
  expect(row.className).toContain("group-data-[collapsible=icon]:[&>:not(:first-child)]:invisible")
  expect(row.className).not.toContain("group-data-[collapsible=icon]:[&>:not(:first-child)]:hidden")

  fireEvent.click(view.getByRole("button", { name: "Toggle rail" }))

  expect(rail?.getAttribute("data-state")).toBe("collapsed")
  expect(view.getByRole("link", { name: "Home" })).toBe(row)
  expect(row.firstElementChild?.textContent).toBe("Icon")
  expect(row.lastElementChild?.textContent).toBe("Home")
})
