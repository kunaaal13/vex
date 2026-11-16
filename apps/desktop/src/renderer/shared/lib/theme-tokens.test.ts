import { describe, expect, test } from "bun:test"

import {
  ALL_PRESETS,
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
  test("Vex's own look sets nothing, so the stylesheet's defaults apply", () => {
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

  test("the washes reproduce the stylesheet at contrast 0", () => {
    // Vex's own look ships as CSS, and a custom theme ships as generated variables. If the two
    // disagree, changing one slider step snaps the shell to a different grey. These are the
    // stylesheet's values (index.css) for the same five colours.
    const light = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 0 }, "light")
    const dark = deriveVariables({ ...presetColors("kriyabot", "dark"), contrast: 0 }, "dark")

    // One sheet: the rail is the page tone, not a darker band.
    expect(light["--app-shell"]).toBe("#f7f7f7")
    expect(light["--sidebar"]).toBe("#f7f7f7")
    expect(light["--background"]).toBe("#f7f7f7")

    expect(dark["--app-shell"]).toBe("#0a0a0a")
    expect(dark["--sidebar"]).toBe("#0a0a0a")
    expect(dark["--background"]).toBe("#0a0a0a")
  })

  test("the shell stays put when the contrast slider moves one step", () => {
    // A custom theme is any theme with `colors` set, so a single slider step switches from the
    // stylesheet to the generator. That switch must not move the shell.
    const base = presetColors("kriyabot", "light")
    const stepped = deriveVariables({ ...base, contrast: 1 }, "light")

    expect(stepped["--app-shell"]).toBe("#f7f7f7")
  })

  test("theme edits keep the default text, selection and semantic colours consistent", () => {
    const light = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 0 }, "light")
    const dark = deriveVariables({ ...presetColors("kriyabot", "dark"), contrast: 0 }, "dark")

    expect(light["--muted-foreground"]).toBe("rgb(46 46 46 / 0.78)")
    expect(dark["--muted-foreground"]).toBe("rgb(242 242 242 / 0.62)")
    expect(light["--selection"]).toBe("rgb(46 46 46 / 0.13)")
    expect(dark["--selection"]).toBe("rgb(242 242 242 / 0.13)")
    expect(light["--border"]).toBe("rgb(46 46 46 / 0.18)")
    expect(dark["--border"]).toBe("rgb(242 242 242 / 0.14)")

    // Link and info are shared semantic hues, independent of the chosen accent.
    for (const variables of [light, dark]) {
      expect(variables).not.toHaveProperty("--link")
      expect(variables).not.toHaveProperty("--info")
    }

    expect(light["--warning"]).toBe("#9a6700")
    expect(light["--warning-text"]).toBe("#875a00")
    expect(dark["--warning"]).toBe("#d29922")
    expect(dark["--warning-text"]).toBe("#d29922")
  })

  test("semantic text and solid-fill ink contrast across shipped presets", () => {
    for (const preset of ALL_PRESETS) {
      for (const variant of ["light", "dark"] as const) {
        const colors = preset[variant]

        if (!colors) continue

        const variables = deriveVariables(colors, variant)
        const tinted = blend(colors.surface, variables["--warning"], 0.16)
        const brandTint = blend(colors.surface, variables["--brand"], 0.12)

        expect(contrast(variables["--warning"], colors.surface)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(variables["--warning-text"], tinted)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(variables["--brand-text"], brandTint)).toBeGreaterThanOrEqual(4.5)
        expect(
          contrast(variables["--warning-foreground"], variables["--warning"]),
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrast(variables["--destructive-foreground"], colors.semanticColors.diffRemoved),
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrast(variables["--success-foreground"], colors.semanticColors.diffAdded),
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("on-fill ink follows the fill even when a custom theme has an unusual surface", () => {
    const base = presetColors("kriyabot", "dark")
    const variables = deriveVariables(
      {
        ...base,
        surface: "#f7f7f7",
        semanticColors: { ...base.semanticColors, diffRemoved: "#f2706b" },
      },
      "dark",
    )

    expect(variables["--destructive-foreground"]).toBe("#000000")
    expect(contrast(variables["--warning"], "#f7f7f7")).toBeGreaterThanOrEqual(4.5)
  })

  test("custom ink drives selection washes and stronger contrast", () => {
    const base = presetColors("nord", "dark")
    const soft = deriveVariables(base, "dark")
    const crisp = deriveVariables({ ...base, contrast: 100 }, "dark")

    expect(soft["--selection"]).toBe("rgb(216 222 233 / 0.13)")
    expect(crisp["--selection"]).toBe("rgb(216 222 233 / 0.195)")
    expect(crisp["--selection-hover"]).toBe("rgb(216 222 233 / 0.3)")
    expect(crisp["--selection-emphasis"]).toBe("rgb(216 222 233 / 0.39)")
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

function blend(background: string, foreground: string, alpha: number): string {
  const channels = [1, 3, 5].map((offset) => {
    const base = Number.parseInt(background.slice(offset, offset + 2), 16)
    const ink = Number.parseInt(foreground.slice(offset, offset + 2), 16)

    return Math.round(base + (ink - base) * alpha)
      .toString(16)
      .padStart(2, "0")
  })

  return `#${channels.join("")}`
}

function brightness(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })

  return (channels[0] ?? 0) * 0.2126 + (channels[1] ?? 0) * 0.7152 + (channels[2] ?? 0) * 0.0722
}

function contrast(first: string, second: string): number {
  const a = brightness(first)
  const b = brightness(second)

  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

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
