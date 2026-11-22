import { afterEach, expect, test } from "bun:test"

import { cleanup, fireEvent } from "@testing-library/react"
import { useState } from "react"

import { renderPage } from "@/tests/app-harness"

import { MobileSettingsStrip } from "./settings-layout"

afterEach(cleanup)

test("mobile settings navigation shows the current section and respects the user's role", async () => {
  const view = await renderPage(() => (
    <MobileSettingsStrip pathname="/settings/memory" admin={false} />
  ))

  expect(view.getByRole("link", { name: "Memory" }).getAttribute("aria-current")).toBe("page")
  const selected = view.getByRole("link", { name: "Memory" }).firstElementChild

  expect(selected?.className).toContain("bg-accent")
  expect(selected?.className).not.toContain("bg-primary")
  expect(view.queryByRole("link", { name: "People" })).toBeNull()
  expect(view.getByRole("link", { name: "Permissions" }).getAttribute("href")).toBe(
    "/settings/permissions",
  )
  expect(view.getByRole("link", { name: "Models" }).getAttribute("href")).toBe("/settings/models")
})

test("mobile settings navigation includes People for admins", async () => {
  const view = await renderPage(() => <MobileSettingsStrip pathname="/settings/people" admin />)

  expect(view.getByRole("link", { name: "People" }).getAttribute("aria-current")).toBe("page")
})

function ChangingSection() {
  const [pathname, setPathname] = useState("/settings/memory")

  return (
    <>
      <button onClick={() => setPathname("/settings/models")}>Change section</button>
      <MobileSettingsStrip pathname={pathname} admin={false} />
    </>
  )
}

test("the current route updates and its link can receive focus", async () => {
  const view = await renderPage(ChangingSection)

  fireEvent.click(view.getByRole("button", { name: "Change section" }))

  const active = view.getByRole("link", { name: "Models" })

  expect(active.getAttribute("aria-current")).toBe("page")
  expect(view.getByRole("link", { name: "Memory" }).getAttribute("aria-current")).toBeNull()
  active.focus()
  expect(document.activeElement).toBe(active)
})

test("an offscreen selected section is brought into the strip without animation", async () => {
  const prototype = HTMLElement.prototype
  const names = ["scrollWidth", "clientWidth", "offsetLeft", "offsetWidth", "scrollTo"] as const
  const saved = names.map((name) => Object.getOwnPropertyDescriptor(prototype, name))
  const calls: ScrollToOptions[] = []

  try {
    Object.defineProperties(prototype, {
      scrollWidth: { configurable: true, get: () => 400 },
      clientWidth: { configurable: true, get: () => 100 },
      offsetLeft: { configurable: true, get: () => 220 },
      offsetWidth: { configurable: true, get: () => 70 },
      scrollTo: { configurable: true, value: (options: ScrollToOptions) => calls.push(options) },
    })

    await renderPage(() => <MobileSettingsStrip pathname="/settings/memory" admin={false} />)

    expect(calls).toContainEqual({ left: 205, behavior: "instant" })
  } finally {
    for (const [index, name] of names.entries()) {
      const descriptor = saved[index]

      if (descriptor) Object.defineProperty(prototype, name, descriptor)
      else Reflect.deleteProperty(prototype, name)
    }
  }
})
