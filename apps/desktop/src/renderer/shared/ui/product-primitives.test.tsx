import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent, waitFor } from "@testing-library/react"

import { renderPage } from "@/tests/app-harness"

import { Badge } from "./badge"
import { LogoTile } from "./brand-logo"
import { Button } from "./button"
import { Card } from "./card"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./dialog"
import { Input } from "./input"
import { InputGroup, InputGroupInput } from "./input-group"
import { PageHeader } from "./page-header"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import { SectionHeading, SettingsCard, SettingsRow, SettingsStatus } from "./settings-panel"
import { StashChip } from "./stash-chip"
import { Textarea } from "./textarea"

afterEach(cleanup)

test("page headings keep the quiet hierarchy and allow actions to wrap", async () => {
  const view = await renderPage(() => (
    <PageHeader
      title="Settings"
      description="Manage your workspace."
      action={<Button>Save settings</Button>}
    />
  ))
  const title = view.getByRole("heading", { level: 1, name: "Settings" })

  expect(title.classList.contains("text-xl")).toBe(true)
  expect(title.classList.contains("font-medium")).toBe(true)
  expect(title.className).not.toContain("tracking-")
  expect(view.getByRole("button", { name: "Save settings" }).parentElement?.className).toContain(
    "flex-wrap",
  )
})

test("settings and content cards share corners without losing status or responsive actions", async () => {
  const view = await renderPage(() => (
    <>
      <SectionHeading title="Connections" action={<Button>Connect another account</Button>} />
      <SettingsCard>
        <SettingsRow
          title="Calendar"
          description="Choose which calendars this account can use."
          status={<SettingsStatus tone="success">Connected</SettingsStatus>}
          control={<Button>Manage calendar access</Button>}
        />
      </SettingsCard>
      <Card data-testid="content">A content card</Card>
      <LogoTile>C</LogoTile>
    </>
  ))
  const title = view.getByRole("heading", { name: "Calendar" })
  const row = title.closest(".rounded-xl")
  const control = view.getByRole("button", { name: "Manage calendar access" }).parentElement

  expect(row?.classList.contains("bg-card")).toBe(true)
  expect(view.getByTestId("content").classList.contains("rounded-xl")).toBe(true)
  expect(view.getByText("C").classList.contains("size-8")).toBe(true)
  expect(control?.classList.contains("flex-wrap")).toBe(true)
  expect(control?.classList.contains("sm:max-w-1/2")).toBe(true)
  expect(view.getByText("Connected").classList.contains("text-success")).toBe(true)
  expect(
    view.getByRole("button", { name: "Connect another account" }).parentElement?.className,
  ).toContain("flex-wrap")
})

test("text fields use one opaque control fill while grouped controls remain transparent", async () => {
  const view = await renderPage(() => (
    <>
      <Input aria-label="Name" aria-invalid="true" />
      <Textarea aria-label="Description" disabled />
      <InputGroup aria-label="Search group">
        <InputGroupInput aria-label="Search" />
      </InputGroup>
    </>
  ))
  const name = view.getByRole("textbox", { name: "Name" })
  const description = view.getByRole("textbox", { name: "Description" })
  const search = view.getByRole("textbox", { name: "Search" })

  for (const field of [name, description, search.parentElement]) {
    expect(field?.classList.contains("bg-control")).toBe(true)
    expect(field?.className).not.toContain("dark:bg-control/32")
  }

  expect(name.getAttribute("aria-invalid")).toBe("true")
  expect(description.hasAttribute("disabled")).toBe(true)
  expect(search.classList.contains("bg-transparent")).toBe(true)
  expect(name.classList.contains("focus-visible:focus-ring-field")).toBe(true)
})

test("labels stay neutral and the primary action follows the preset", async () => {
  const view = await renderPage(() => (
    <>
      <Badge>Selected</Badge>
      <Button>Save</Button>
    </>
  ))

  expect(view.getByText("Selected").classList.contains("bg-accent")).toBe(true)
  expect(view.getByText("Selected").className).not.toContain("bg-primary")
  expect(view.getByRole("button", { name: "Save" }).classList.contains("bg-primary")).toBe(true)
})

test("dialogs keep their own layout overrides and close with Escape", async () => {
  const view = await renderPage(() => (
    <Dialog>
      <DialogTrigger render={<Button />}>Open editor</DialogTrigger>
      <DialogContent className="rounded-md sm:max-w-2xl">
        <DialogTitle>Editor</DialogTitle>
        <Input aria-label="Draft" />
      </DialogContent>
    </Dialog>
  ))
  const trigger = view.getByRole("button", { name: "Open editor" })

  trigger.focus()
  fireEvent.click(trigger)
  const dialog = await view.findByRole("dialog", { name: "Editor" })

  expect(dialog.classList.contains("rounded-md")).toBe(true)
  expect(dialog.classList.contains("sm:max-w-2xl")).toBe(true)
  expect(dialog.classList.contains("shadow-control")).toBe(true)
  expect(dialog.classList.contains("motion-reduce:scale-100!")).toBe(true)
  fireEvent.keyDown(view.getByRole("textbox", { name: "Draft" }), { key: "Escape" })
  await waitFor(() => expect(view.queryByRole("dialog", { name: "Editor" })).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

test("popovers stay opaque, bounded and scrollable independently of the page", async () => {
  const view = await renderPage(() => (
    <Popover>
      <PopoverTrigger render={<Button />}>Open options</PopoverTrigger>
      <PopoverContent>Options</PopoverContent>
    </Popover>
  ))

  fireEvent.click(view.getByRole("button", { name: "Open options" }))
  const content = await view.findByText("Options")

  for (const name of [
    "bg-popover",
    "shadow-control",
    "max-h-(--available-height)",
    "overflow-y-auto",
    "overscroll-contain",
  ]) {
    expect(content.classList.contains(name)).toBe(true)
  }
})

test("stash restore uses the browser platform shortcut without changing its action", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "platform")
  const restore = mock()

  try {
    for (const [platform, shortcut] of [
      ["MacIntel", "⌘S"],
      ["Linux x86_64", "Ctrl+S"],
    ]) {
      Object.defineProperty(navigator, "platform", { configurable: true, value: platform })
      const view = await renderPage(() => <StashChip onRestore={restore} />)
      const button = view.getByRole("button", { name: `Stashed draft · ${shortcut} to restore` })

      fireEvent.click(button)
      view.unmount()
    }

    expect(restore).toHaveBeenCalledTimes(2)
  } finally {
    if (descriptor) Object.defineProperty(navigator, "platform", descriptor)
    else Reflect.deleteProperty(navigator, "platform")
  }
})
