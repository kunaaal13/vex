import { afterEach, expect, test } from "bun:test"

import { act, cleanup, fireEvent } from "@testing-library/react"

import { currentCodeTheme, DEFAULT_CODE_THEME } from "@/shared/lib/code-theme"
import { chooseTheme, currentColors, currentTheme } from "@/shared/lib/theme"
import { ALL_PRESETS } from "@/shared/lib/theme-tokens"
import { renderPage } from "@/tests/app-harness"

import { AppearancePage } from "./appearance-page"

afterEach(cleanup)

test("appearance has one title and neutral selection without exposing the hidden colour editor", async () => {
  const view = await renderPage(AppearancePage)

  expect(view.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  expect(view.getByRole("heading", { level: 1 }).textContent).toBe("Appearance")
  expect(view.queryByRole("heading", { name: "Colors" })).toBeNull()
  expect(view.getByText("Device and editor options")).toBeTruthy()

  const checked = view.getAllByRole("radio", { checked: true })

  for (const radio of checked) {
    const selection = radio.nextElementSibling

    expect(selection?.className).toContain("border-foreground")
    expect(selection?.className).not.toContain("border-primary")
  }
})

test("choosing a look applies both variants and code while retaining grain through theme switches", async () => {
  const view = await renderPage(AppearancePage)
  const preset = ALL_PRESETS.find((option) => option.id !== currentColors().dark.preset)

  if (!preset) throw new Error("A second preset is required for this test")

  fireEvent.click(view.getByRole("button", { name: "Grain" }))
  fireEvent.click(view.getByRole("radio", { name: preset.label }))

  expect(currentColors().light.preset).toBe(preset.id)
  expect(currentColors().dark.preset).toBe(preset.id)
  expect(currentCodeTheme()).toBe(preset.code ?? DEFAULT_CODE_THEME)
  expect(view.getByRole("button", { name: "Grain" }).getAttribute("aria-pressed")).toBe("true")

  act(() => chooseTheme("light"))
  expect(currentTheme()).toBe("light")
  act(() => chooseTheme("dark"))
  expect(currentTheme()).toBe("dark")
  expect(view.getByRole("button", { name: "Grain" }).getAttribute("aria-pressed")).toBe("true")
})
