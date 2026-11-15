import { afterEach, expect, test } from "bun:test"

import { cleanup } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

import { SidebarMenuButton, SidebarProvider } from "./sidebar"

afterEach(cleanup)

test("collapsed sidebar rows retain names and explicit labels", async () => {
  const view = await renderPage(() => (
    <SidebarProvider open={false}>
      <SidebarMenuButton tooltip="Home" render={<a href="/">Home</a>}>
        <span aria-hidden="true">icon</span>
        <span hidden>Home</span>
      </SidebarMenuButton>
      <SidebarMenuButton tooltip="Bot" render={<a href="/bot" aria-label="Back to bot" />}>
        <span aria-hidden="true">icon</span>
      </SidebarMenuButton>
      <SidebarMenuButton tooltip="Project" aria-label="Open project">
        <span aria-hidden="true">icon</span>
      </SidebarMenuButton>
    </SidebarProvider>
  ))

  expect(view.getByRole("link", { name: "Home" })).toBeTruthy()
  expect(view.getByRole("link", { name: "Back to bot" })).toBeTruthy()
  expect(view.getByRole("button", { name: "Open project" })).toBeTruthy()
})
