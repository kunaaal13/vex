import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent } from "@testing-library/react"
import { useState } from "react"

import { SidebarInset, SidebarProvider } from "@/shared/ui/sidebar"
import { renderPage } from "@/tests/app-harness"

import { FLAT_CONTENT } from "./app-shell-frame"
import { ShellSidebar, SidebarTopBar, TitleBarToggle } from "./sidebar-header"

afterEach(cleanup)

function ShellNavigation() {
  const [open, setOpen] = useState(true)
  const [searches, setSearches] = useState(0)

  return (
    <SidebarProvider open={open} onOpenChange={setOpen}>
      <ShellSidebar>
        <SidebarTopBar onSearch={() => setSearches(searches + 1)} />
        <a href="/inbox">Inbox</a>
      </ShellSidebar>
      <SidebarInset className={FLAT_CONTENT}>
        <input aria-label="Composer" />
      </SidebarInset>
      <TitleBarToggle />
      <output aria-label="Searches">{searches}</output>
    </SidebarProvider>
  )
}

test("closing the sidebar removes the rail and disables its controls; the title-bar control reopens it", async () => {
  const view = await renderPage(ShellNavigation)
  const sidebar = view.container.querySelector('[data-slot="sidebar"][data-state]')
  const container = view.container.querySelector('[data-slot="sidebar-container"]')
  const gap = view.container.querySelector('[data-slot="sidebar-gap"]')

  fireEvent.click(view.getAllByRole("button", { name: "Collapse sidebar" })[0]!)

  expect(sidebar?.getAttribute("data-collapsible")).toBe("offcanvas")
  expect(container?.hasAttribute("inert")).toBe(true)
  expect(container?.className).toContain("invisible")
  expect(gap?.className).toContain("group-data-[collapsible=offcanvas]:w-0")

  const reopen = view.getAllByRole("button", { name: "Expand sidebar" }).at(-1)!

  expect(reopen.parentElement?.className).toContain("md:block")
  fireEvent.click(reopen)

  expect(sidebar?.getAttribute("data-state")).toBe("expanded")
  expect(container?.hasAttribute("inert")).toBe(false)
  expect(container?.className).not.toContain("invisible")
})

test("persistent header search invokes the command action", async () => {
  const view = await renderPage(ShellNavigation)

  fireEvent.click(view.getByRole("button", { name: "Search" }))

  expect(view.getByLabelText("Searches").textContent).toBe("1")
})

test("the sidebar shortcut still closes and reopens the full sidebar", async () => {
  const view = await renderPage(ShellNavigation)
  const sidebar = view.container.querySelector('[data-slot="sidebar"][data-state]')

  fireEvent.keyDown(document, { key: "b", ctrlKey: true })
  expect(sidebar?.getAttribute("data-state")).toBe("collapsed")
  fireEvent.keyDown(document, { key: "b", ctrlKey: true })
  expect(sidebar?.getAttribute("data-state")).toBe("expanded")
})

test("closing a focused sidebar control moves focus to reopen", async () => {
  const view = await renderPage(ShellNavigation)
  const collapse = view.getAllByRole("button", { name: "Collapse sidebar" })[0]!

  act(() => collapse.focus())
  fireEvent.click(collapse)

  expect(document.activeElement).toBe(view.container.querySelector("[data-sidebar-reopen] button"))
})

test("closing with the shortcut preserves composer focus and removes the inset frame", async () => {
  const view = await renderPage(ShellNavigation)
  const composer = view.getByRole("textbox", { name: "Composer" })

  act(() => composer.focus())
  fireEvent.keyDown(composer, { key: "b", ctrlKey: true })

  expect(document.activeElement).toBe(composer)
  expect(view.container.querySelector('[data-slot="sidebar-inset"]')?.className).toContain(
    FLAT_CONTENT,
  )
})

test("open navigation has one vertical divider and an edge-to-edge content surface", async () => {
  const view = await renderPage(ShellNavigation)
  const container = view.container.querySelector('[data-slot="sidebar-container"]')
  const content = view.container.querySelector('[data-slot="sidebar-inset"]')

  expect(container?.className.split(" ")).toContain("border-r")
  expect(container?.className.split(" ")).toContain("border-app-surface-divider")

  for (const utility of ["md:m-0!", "md:rounded-none!", "md:border-0!", "md:shadow-none!"]) {
    expect(content?.className.split(" ")).toContain(utility)
  }
})
