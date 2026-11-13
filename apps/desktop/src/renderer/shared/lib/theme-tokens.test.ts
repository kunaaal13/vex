import { describe, expect, test } from "bun:test"

import {
  DEFAULT_THEME_COLORS,
  deriveVariables,
  parseThemeColors,
  parseThemeShareString,
  presetColors,
  presetsFor,
  themeShareString,
  themeVariables,
  withColors,
} from "./theme-tokens"

describe("theme tokens", () => {
  test("Kriyabot's own look sets nothing, so the stylesheet's defaults apply", () => {
    expect(themeVariables(DEFAULT_THEME_COLORS.light, "light")).toBeNull()
    expect(themeVariables(DEFAULT_THEME_COLORS.dark, "dark")).toBeNull()
  })

  test("a preset sets every colour token from its five colours", () => {
    const variables = themeVariables({ preset: "nord", colors: null }, "dark")

    expect(variables?.["--background"]).toBe(presetColors("nord", "dark").surface)
    expect(variables?.["--brand"]).toBe(presetColors("nord", "dark").accent)
    expect(Object.keys(variables ?? {})).toContain("--composer-focus-border")
  })

  test("contrast strengthens borders", () => {
    const soft = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 0 }, "light")
    const crisp = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 100 }, "light")

    expect(soft["--border"]).not.toBe(crisp["--border"])
  })

  test("colours edited back to the preset's count as unchanged", () => {
    const nord = presetColors("nord", "dark")

    expect(withColors("nord", { ...nord }, "dark")).toEqual({ preset: "nord", colors: null })
    expect(withColors("nord", { ...nord, contrast: 10 }, "dark").colors).not.toBeNull()
  })

  test("presets offer only the variants they have", () => {
    expect(presetsFor("light").map((preset) => preset.id)).not.toContain("dracula")
    expect(presetsFor("dark").map((preset) => preset.id)).toContain("dracula")
  })
})

describe("share strings", () => {
  test("a copied theme imports back to the same variant and colours", () => {
    const theme = {
      preset: "gruvbox",
      colors: { ...presetColors("gruvbox", "light"), contrast: 30 },
    }

    const parsed = parseThemeShareString(themeShareString(theme, "light"))

    expect(parsed).toEqual({ variant: "light", theme })
  })

  test("a theme from the Codex app imports, with its fonts ignored", () => {
    const shared = `codex-theme-v1:${JSON.stringify({
      codeThemeId: "linear",
      theme: {
        accent: "#5E6AD2",
        contrast: 40,
        fonts: { code: "Berkeley Mono", ui: "Inter" },
        ink: "#e2e4e7",
        opaqueWindows: true,
        semanticColors: { diffAdded: "#4cb782", diffRemoved: "#eb5757", skill: "#bb87fc" },
        surface: "#08090a",
      },
      variant: "dark",
    })}`

    expect(parseThemeShareString(shared)).toEqual({
      variant: "dark",
      theme: {
        preset: "kriyabot",
        colors: {
          accent: "#5e6ad2",
          surface: "#08090a",
          ink: "#e2e4e7",
          contrast: 40,
          semanticColors: { diffAdded: "#4cb782", diffRemoved: "#eb5757", skill: "#bb87fc" },
        },
      },
    })
  })

  test("anything else says why it cannot be read", () => {
    expect(parseThemeShareString("hello")).toHaveProperty("error")
    expect(parseThemeShareString('codex-theme-v1:{"variant":"dark","theme":{}}')).toHaveProperty(
      "error",
    )
  })
})

test("stored colours fall back per variant when unreadable", () => {
  expect(parseThemeColors("not json")).toEqual(DEFAULT_THEME_COLORS)
  expect(parseThemeColors(JSON.stringify({ light: { preset: "dracula", colors: null } }))).toEqual(
    DEFAULT_THEME_COLORS,
  )
})
