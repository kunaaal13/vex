import { afterEach, expect, mock, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import { useState } from "react"

import { renderPage } from "@/tests/app-harness"

import { Button } from "./button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"
import { Input } from "./input"
import { SegmentedControl, SegmentedControlItem } from "./segmented-control"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select"
import { Switch } from "./switch"

afterEach(cleanup)

const dialogTrigger = <Button />

function Choices() {
  const [value, setValue] = useState("light")

  return (
    <SegmentedControl value={value} onValueChange={setValue} aria-label="Appearance">
      <SegmentedControlItem value="light">Light</SegmentedControlItem>
      <SegmentedControlItem value="dark">Dark</SegmentedControlItem>
    </SegmentedControl>
  )
}

test("menu actions remain available to the keyboard", async () => {
  const choose = mock()
  const view = await renderPage(() => (
    <DropdownMenu>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={choose}>Rename</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ))
  const trigger = view.getByRole("button", { name: "Actions" })

  trigger.focus()
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  const item = await view.findByRole("menuitem", { name: "Rename" })

  item.focus()
  fireEvent.keyDown(item, { key: "Enter" })
  expect(choose).toHaveBeenCalledTimes(1)
})

test("a segmented control is one choice that keeps its active option", async () => {
  const view = await renderPage(() => <Choices />)
  const group = view.getByRole("radiogroup", { name: "Appearance" })
  const light = view.getByRole("radio", { name: "Light" })
  const dark = view.getByRole("radio", { name: "Dark" })

  expect(group).toBeTruthy()
  expect(light.getAttribute("aria-checked")).toBe("true")
  fireEvent.click(dark)
  expect(dark.getAttribute("aria-checked")).toBe("true")
  expect(light.getAttribute("aria-checked")).toBe("false")
  fireEvent.click(dark)
  expect(dark.getAttribute("aria-checked")).toBe("true")
})

test("the compact switch toggles and honours disabled state", async () => {
  const changed = mock()
  const view = await renderPage(() => (
    <>
      <Switch aria-label="Alerts" onCheckedChange={changed} />
      <Switch aria-label="Unavailable" disabled onCheckedChange={changed} />
    </>
  ))

  fireEvent.click(view.getByRole("switch", { name: "Alerts" }))
  expect(changed).toHaveBeenCalledTimes(1)
  expect(changed.mock.calls[0]?.[0]).toBe(true)
  fireEvent.click(view.getByRole("switch", { name: "Unavailable" }))
  expect(changed).toHaveBeenCalledTimes(1)
})

test("the input and select remain usable inside a dialog", async () => {
  const changed = mock()
  const view = await renderPage(() => (
    <Dialog>
      <DialogTrigger render={dialogTrigger}>Edit</DialogTrigger>
      <DialogContent>
        <DialogTitle>Edit options</DialogTitle>
        <Input aria-label="Name" defaultValue="Vector" />
        <Select defaultValue="one" onValueChange={changed}>
          <SelectTrigger aria-label="Choice">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="one">One</SelectItem>
            <SelectItem value="two">Two</SelectItem>
          </SelectContent>
        </Select>
      </DialogContent>
    </Dialog>
  ))

  fireEvent.click(view.getByRole("button", { name: "Edit" }))
  const input = await view.findByRole("textbox", { name: "Name" })

  fireEvent.change(input, { target: { value: "Vex" } })
  expect(input).toHaveProperty("value", "Vex")
  fireEvent.click(view.getByRole("combobox", { name: "Choice" }))
  const option = await view.findByRole("option", { name: "Two" })

  fireEvent.pointerDown(option, { pointerType: "mouse" })
  fireEvent.click(option)
  expect(changed).toHaveBeenCalledWith("two")
})
