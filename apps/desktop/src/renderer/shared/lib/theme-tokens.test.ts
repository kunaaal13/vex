import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

import {
  ALL_PRESETS,
  DEFAULT_PRESET,
  DEFAULT_THEME_COLORS,
  deriveVariables,
  parseThemeColors,
  parseThemeShareString,
  presetColors,
  presetsFor,
  themeShareString,
  themeVariables,
  variantColors,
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
    expect(Object.keys(variables ?? {})).toContain("--track")
  })

  test("contrast strengthens borders", () => {
    const soft = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 0 }, "light")
    const crisp = deriveVariables({ ...presetColors("kriyabot", "light"), contrast: 100 }, "light")

    expect(soft["--border"]).not.toBe(crisp["--border"])
  })

  test("the washes reproduce the stylesheet at contrast 0", () => {
    // Vex's own look ships as CSS, and a custom theme ships as generated variables. If the two
    // disagree, changing one slider step snaps the shell to a different grey.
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
    const base = presetColors("kriyabot", "light")
    const stepped = deriveVariables({ ...base, contrast: 1 }, "light")

    expect(stepped["--app-shell"]).toBe("#f7f7f7")
  })

  test("the default look in index.css is the derivation of Vex's own colours", () => {
    // The stylesheet is the default look and the derivation is every other look, so the same
    // contract has two homes. This is the seam: the stylesheet may not drift from the generator.
    const stylesheet = readFileSync(new URL("../../app/styles/index.css", import.meta.url), "utf8")
    const root = stylesheet.slice(stylesheet.indexOf(":root {"))
    const darkAt = root.indexOf("@variant dark {")
    const light = declarations(root.slice(0, darkAt))
    const dark = declarations(root.slice(darkAt, root.indexOf("\n}\n", darkAt)))

    for (const [variant, written] of [
      ["light", light],
      ["dark", dark],
    ] as const) {
      for (const [name, value] of Object.entries(
        tokens(presetColors(DEFAULT_PRESET.id, variant), variant),
      )) {
        expect(`${name}: ${written.get(name)}`).toBe(`${name}: ${value}`)
      }
    }
  })

  test("every token has one meaning: two text levels, no third", () => {
    const variables = deriveVariables(presetColors("kriyabot", "light"), "light")

    expect(variables).not.toHaveProperty("--text-secondary")
    expect(variables).not.toHaveProperty("--text-tertiary")
    expect(variables).not.toHaveProperty("--accent-tint")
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
          contrast(variables["--destructive-foreground"], variables["--destructive"]),
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          contrast(variables["--success-foreground"], variables["--success"]),
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("every preset carries both variants, so system appearance works", () => {
    for (const preset of ALL_PRESETS) {
      expect(`${preset.id} light ${Boolean(preset.light)}`).toBe(`${preset.id} light true`)
      expect(`${preset.id} dark ${Boolean(preset.dark)}`).toBe(`${preset.id} dark true`)
    }
  })

  test("text clears AA and lines clear 3:1 in every preset and variant", () => {
    // The contract `deriveVariables` promises. A preset is five colours; everything a reader
    // depends on being legible is derived, so this holds without hand-checking each scheme.
    for (const preset of ALL_PRESETS) {
      for (const variant of ["light", "dark"] as const) {
        const variables = tokens(
          variantColors({ preset: preset.id, colors: null }, variant),
          variant,
        )
        const surface = channels(token(variables, "--background"))
        const fills = ["--background", "--card", "--muted", "--popover"].map((name) =>
          composite(channels(token(variables, name)), surface),
        )

        for (const name of [
          "--foreground",
          "--muted-foreground",
          "--destructive",
          "--success",
          "--warning",
          "--skill",
          "--link",
          "--brand-text",
        ]) {
          for (const fill of fills) {
            const ratio = contrastRatio(composite(channels(token(variables, name)), fill), fill)

            expect(`${preset.id} ${variant} ${name} ${ratio >= 4.5}`).toBe(
              `${preset.id} ${variant} ${name} true`,
            )
          }
        }

        for (const name of ["--input", "--ring"]) {
          const line = composite(channels(token(variables, name)), surface)
          const ratio = contrastRatio(line, surface)

          expect(`${preset.id} ${variant} ${name} ${ratio >= 3}`).toBe(
            `${preset.id} ${variant} ${name} true`,
          )
        }
      }
    }
  })

  test("on-fill ink follows the fill even when a custom theme has an unusual surface", () => {
    const base = presetColors("kriyabot", "dark")
    const pale = deriveVariables(
      { ...base, semanticColors: { ...base.semanticColors, diffRemoved: "#f8d7d4" } },
      "dark",
    )
    const light = deriveVariables({ ...base, surface: "#f7f7f7" }, "dark")

    expect(pale["--destructive-foreground"]).toBe("#000000")
    expect(light["--warning-foreground"]).not.toBe(
      pale["--warning-foreground"] === "#000000" ? "#000000" : pale["--warning-foreground"],
    )
    expect(contrast(light["--warning"], "#f7f7f7")).toBeGreaterThanOrEqual(4.5)
    expect(
      contrast(light["--destructive-foreground"], light["--destructive"]),
    ).toBeGreaterThanOrEqual(4.5)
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

  test("presets are distinct looks, each with a code theme to match", () => {
    expect(new Set(ALL_PRESETS.map((preset) => preset.id)).size).toBe(ALL_PRESETS.length)
    expect(presetsFor("light").length).toBe(ALL_PRESETS.length)
    expect(presetsFor("dark").length).toBe(ALL_PRESETS.length)

    for (const preset of ALL_PRESETS) {
      if (preset.id === DEFAULT_PRESET.id) continue

      expect(`${preset.id} ${Boolean(preset.code)}`).toBe(`${preset.id} true`)
    }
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
  expect(parseThemeColors(JSON.stringify({ light: { preset: "monokai", colors: null } }))).toEqual(
    DEFAULT_THEME_COLORS,
  )
})

/** One token's value, or a failure that names it. */
function token(variables: Record<string, string>, name: string): string {
  const value = variables[name]

  if (value === undefined) throw new Error(`missing token ${name}`)

  return value
}

/** The derivation of one theme, as a map: the tests read tokens by name. */
function tokens(
  colors: Parameters<typeof deriveVariables>[0],
  variant: Parameters<typeof deriveVariables>[1],
): Record<string, string> {
  return deriveVariables(colors, variant)
}

/** The `--name: value` pairs a block of CSS declares. */
function declarations(css: string): Map<string, string> {
  const pairs = new Map<string, string>()

  for (const match of css.matchAll(/^\s+(--[a-z0-9-]+):\s*([^;]+);/gmu)) {
    pairs.set(match[1] as string, (match[2] as string).trim())
  }

  return pairs
}

/** A token as channels and an alpha: `#rrggbb` or `rgb(r g b / a)`. */
function channels(value: string): [number, number, number, number] {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)

  if (hex) {
    const digits = hex[1] as string

    return [
      Number.parseInt(digits.slice(0, 2), 16),
      Number.parseInt(digits.slice(2, 4), 16),
      Number.parseInt(digits.slice(4, 6), 16),
      1,
    ]
  }

  const rgb = value.match(/rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)/)

  if (!rgb) throw new Error(`unreadable colour: ${value}`)

  return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4])]
}

function composite(
  [red, green, blue, alpha]: [number, number, number, number],
  background: [number, number, number, number],
) {
  const mix = (foreground: number, base: number) =>
    Math.round(foreground * alpha + base * (1 - alpha))

  return [mix(red, background[0]), mix(green, background[1]), mix(blue, background[2]), 1] as [
    number,
    number,
    number,
    number,
  ]
}

function contrastRatio(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  const first = brightness(a)
  const second = brightness(b)

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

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

function brightness(value: string | [number, number, number, number]): number {
  const channels =
    typeof value === "string"
      ? [1, 3, 5].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16))
      : value.slice(0, 3)

  const linear = channels.map((channel) => {
    const scaled = channel / 255

    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  })

  return (linear[0] ?? 0) * 0.2126 + (linear[1] ?? 0) * 0.7152 + (linear[2] ?? 0) * 0.0722
}

function contrast(first: string, second: string): number {
  const a = brightness(first)
  const b = brightness(second)

  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
