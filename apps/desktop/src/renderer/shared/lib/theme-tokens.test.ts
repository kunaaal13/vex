import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"

import {
  ALL_PRESETS,
  DEFAULT_PRESET,
  DEFAULT_THEME_COLORS,
  deriveVariables,
  isLookEdited,
  lookColors,
  parseThemeColors,
  parseThemeShareString,
  presetColors,
  presetsFor,
  themeShareString,
  themeVariables,
  variantColors,
  withColors,
  withPreset,
} from "./theme-tokens"

describe("theme tokens", () => {
  test("Vex's own look sets nothing, so the stylesheet's defaults apply", () => {
    expect(themeVariables(DEFAULT_THEME_COLORS.light, "light")).toBeNull()
    expect(themeVariables(DEFAULT_THEME_COLORS.dark, "dark")).toBeNull()
  })

  test("a preset sets every colour token from its five colours", () => {
    const variables = themeVariables({ preset: "nord", colors: null, custom: {} }, "dark")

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
    // `-foreground` is the ink on a solid fill, so an info-foreground equal to info made
    // `bg-info text-info-foreground` a 1:1 pair. Tint text is `--info`; solid fill is `--info-on-fill`.
    expect(variables).not.toHaveProperty("--info-foreground")
  })

  test("semantic text and solid-fill ink contrast across shipped presets", () => {
    for (const preset of ALL_PRESETS) {
      for (const variant of ["light", "dark"] as const) {
        const colors = preset[variant]

        if (!colors) continue

        const variables = deriveVariables(colors, variant)
        const brandTint = blend(colors.surface, variables["--brand"], 0.12)

        expect(contrast(variables["--warning"], colors.surface)).toBeGreaterThanOrEqual(4.5)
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
        expect(contrast(variables["--info-on-fill"], variables["--info"])).toBeGreaterThanOrEqual(
          4.5,
        )
        // Text on the semantic tints is measured over every fill in `theme-contrast.test.ts`.
      }
    }
  })

  test("every preset carries both variants, so system appearance works", () => {
    for (const preset of ALL_PRESETS) {
      expect(`${preset.id} light ${Boolean(preset.light)}`).toBe(`${preset.id} light true`)
      expect(`${preset.id} dark ${Boolean(preset.dark)}`).toBe(`${preset.id} dark true`)
    }
  })

  test("a hostile pair cannot make the page unreadable", () => {
    // The Appearance page writes the pair a person reads straight from a text field, so a plausible
    // edit (a dark scheme's ink typed into the light one) used to ship body text at 1.02:1 — on the
    // page holding the switch that would undo it.
    const hostile = { ...presetColors("kriyabot", "light"), surface: "#ffffff", ink: "#fdfdfd" }
    const dark = { ...presetColors("kriyabot", "dark"), surface: "#0a0a0a", ink: "#0b0b0b" }

    for (const [colors, variant] of [
      [hostile, "light"],
      [dark, "dark"],
    ] as const) {
      const variables = tokens(colors, variant)
      const surface = channels(token(variables, "--background"))
      const fills = ["--background", "--card", "--muted", "--popover"].map((name) =>
        composite(channels(token(variables, name)), surface),
      )

      expect(contrast(colors.ink, colors.surface)).toBeLessThan(4.5)
      expect(
        contrastRatio(composite(channels(token(variables, "--foreground")), surface), surface),
      ).toBeGreaterThanOrEqual(4.5)

      for (const name of ["--foreground", "--muted-foreground"]) {
        for (const fill of fills) {
          const ratio = contrastRatio(composite(channels(token(variables, name)), fill), fill)

          expect(`${variant} ${name} on ${fill.join(",")} ${ratio >= 4.5}`).toBe(
            `${variant} ${name} on ${fill.join(",")} true`,
          )
        }
      }

      // The controls that undo it keep their own ink and edges: the button that resets the look,
      // and the field the pair was typed into.
      expect(
        contrastRatio(
          composite(channels(token(variables, "--primary-foreground")), surface),
          composite(channels(token(variables, "--primary")), surface),
        ),
      ).toBeGreaterThanOrEqual(4.5)

      for (const name of ["--input", "--ring"]) {
        const line = composite(channels(token(variables, name)), surface)

        expect(`${variant} ${name} ${contrastRatio(line, surface) >= 3}`).toBe(
          `${variant} ${name} true`,
        )
      }
    }
  })

  test("text clears AA and lines clear 3:1 in every preset and variant", () => {
    // The contract `deriveVariables` promises. A preset is five colours; everything a reader
    // depends on being legible is derived, so this holds without hand-checking each scheme.
    for (const preset of ALL_PRESETS) {
      for (const variant of ["light", "dark"] as const) {
        const variables = tokens(
          variantColors({ preset: preset.id, colors: null, custom: {} }, variant),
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
          "--warning-text",
          "--status-neutral",
          "--info",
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

        // A control's edge is read on the page and on the control's own fill.
        for (const fill of [surface, composite(channels(token(variables, "--card")), surface)]) {
          for (const name of ["--input", "--ring"]) {
            const line = composite(channels(token(variables, name)), fill)
            const ratio = contrastRatio(line, fill)

            expect(`${preset.id} ${variant} ${name} ${ratio >= 3}`).toBe(
              `${preset.id} ${variant} ${name} true`,
            )
          }
        }

        // A bordered field rings two pixels inside its own border, in the foreground rather than
        // in `--ring`: `--ring` and `--input` are the same colour, and a ring the same colour as
        // the edge beside it is no ring at all. The ring is the page's ink, so it clears the fill
        // the field paints, not the page behind it: an input is `bg-background`, the dark variant
        // washes `--control` at 32% over it, and a select is `--control` outright. Every fill a
        // control can sit on is measured; how far the ring stands off a look's own border follows
        // from how much ink that border carries, which the default look's test below pins.
        const control = composite(channels(token(variables, "--control")), surface)
        const fieldRing = composite(channels(token(variables, "--foreground")), surface)
        const input =
          variant === "dark"
            ? composite([control[0], control[1], control[2], 0.32], surface)
            : surface

        for (const [name, fill] of [
          ["select", control],
          ["input", input],
        ] as const) {
          const ringRatio = contrastRatio(fieldRing, fill)

          expect(`${preset.id} ${variant} ${name} field ring ${ringRatio >= 4.5}`).toBe(
            `${preset.id} ${variant} ${name} field ring true`,
          )
        }

        // A slider thumb's edge is drawn over the thumb and read against the track under it, so
        // what has to clear 3:1 is the painted edge, not the token against the surface it is not
        // drawn on.
        const track = composite(channels(token(variables, "--track")), surface)
        const painted = composite(channels(token(variables, "--thumb")), surface)
        const paintedRatio = contrastRatio(painted, track)

        expect(`${preset.id} ${variant} thumb ${paintedRatio >= 3}`).toBe(
          `${preset.id} ${variant} thumb true`,
        )
      }
    }
  })

  test("a field's ring stands off its own border in Vex's own look", () => {
    // The field's edge is ink at 54% and the ring token ink at 56%: a field ringed in `--ring`
    // measured 1.04:1 against its own border. The field rings inset in the foreground instead,
    // which clears 3:1 on that border as well as on the fill it sits in.
    for (const variant of ["light", "dark"] as const) {
      const variables = tokens(
        { ...presetColors(DEFAULT_PRESET.id, variant), contrast: 0 },
        variant,
      )
      const surface = channels(token(variables, "--background"))
      const field = composite(surface, surface)
      const edge = composite(channels(token(variables, "--input")), field)
      const ring = composite(channels(token(variables, "--foreground")), field)
      const ratio = contrastRatio(ring, edge)

      expect(`${variant} field ring on its edge ${ratio >= 3}`).toBe(
        `${variant} field ring on its edge true`,
      )
    }
  })

  test("a focus indicator is an outline, and a field spends the ring measured above", () => {
    // A box-shadow ring is forced to none in Windows high contrast, so a control that shows one
    // has no focus indicator there. And the utilities are what the pair above measures: a field
    // that spends `focus-ring-inset` draws `--ring` two pixels inside `--input`, a ring the same
    // colour as the edge beside it.
    const shadowRing = /focus-(?:visible|within):ring(?!-offset)/
    // The same dead cue in border form, in a class or in the stylesheet: `--ring` is `--input`
    // (1.04:1) and 1.40:1 off `--border`, so a control whose only focus state was that swap
    // showed no focus at all. The composer and the input group both shipped it.
    const borderCue = /\bborder-ring\b|border-color:\s*var\(--ring\)/
    // A field that hides the native outline owes a ring in the same class string: its own, or the
    // shell's `has-[…focus-visible]` when the shell draws the edge. An overlay menu is not a
    // field; its rows ring, and its own surface carries no focus.
    const fieldEdge = /(?<![\w-])border(?:-input|-border)?(?=\s|$|")/
    const hiddenOutline = /(?<![\w-])outline-(?:none|hidden)(?=\s|$)/
    const ring = /focus-ring(?:-inset|-field)?/
    const overlay = /bg-popover/
    const offenders: string[] = []

    for (const file of [...rendererSources(), "app/styles/index.css"]) {
      const lines = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").split("\n")

      for (const [index, line] of lines.entries()) {
        const found = line.match(shadowRing) ?? line.match(borderCue)

        if (found) offenders.push(`${file}:${index + 1}: ${found[0]}`)

        if (
          fieldEdge.test(line) &&
          hiddenOutline.test(line) &&
          !ring.test(line) &&
          !overlay.test(line)
        ) {
          offenders.push(`${file}:${index + 1}: a bordered field hides the outline with no ring`)
        }
      }
    }

    expect(offenders.join("\n")).toBe("")

    // The field surfaces: the shared controls, the group that shells one, and the two shells that
    // draw a field's edge around a borderless control (the composer and the markdown card), whose
    // ring lands on the edge `focus-within`/`has-[…]` reaches rather than on the editor itself.
    // Each owes the ring measured above; a module here that loses it fails here, and a new inline
    // bordered field that hides an outline fails the scan above.
    for (const file of [
      "shared/ui/input.tsx",
      "shared/ui/textarea.tsx",
      "shared/ui/select.tsx",
      "shared/ui/input-group.tsx",
      "shared/ui/composer.tsx",
      "shared/ui/markdown-editor.tsx",
    ]) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8")

      expect(`${file} ${source.includes("focus-ring")}`).toBe(`${file} true`)
    }
  })

  test("a text colour is a token, undiluted, and never a palette shade", () => {
    // The pair a person reads is the class the component carries, and only the token itself is the
    // colour the contract above measured. A raw Tailwind shade sits outside the contract (the
    // approval pill shipped amber-500, 1.99:1 on the composer), and a diluted token is not that
    // token's value (the turn footer shipped muted-foreground/80, 4.01:1 on the page).
    //
    // The token names are read from the stylesheet, not listed here: a hand-kept copy of the
    // inventory goes stale the moment a token is added, and then quietly covers less.
    //
    // What it covers is the colour a class names, not the paint. A colour set outside a class, in
    // an inline style or a chart series, is out of reach; third party marks (brand-logo.tsx) and
    // data series are why it stays that way. A colour the product genuinely needs belongs in a
    // theme preset, not in a component.
    const tokens = textTokens()

    // A theme block that moves or is rewritten away would leave the scan matching nothing and
    // passing quietly, so the inventory has a floor. Fewer names than this is a failure, not a
    // quieter guard, and the pair test above reads the same file, so it fails with it.
    expect(tokens.length).toBeGreaterThan(50)

    const diluted = new RegExp(`\\btext-(?:${tokens.join("|")})/`)
    const colour = new RegExp(`\\btext-(?:${tokens.join("|")})(?![\\w-])`)
    const offenders: string[] = []

    for (const file of rendererSources()) {
      const lines = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").split("\n")

      for (const [index, line] of lines.entries()) {
        const found =
          line.match(PALETTE_TEXT) ??
          line.match(TEXT_RAW) ??
          line.match(diluted) ??
          faded(line, colour)

        if (found) offenders.push(`${file}:${index + 1}: ${found[0]}`)
      }
    }

    expect(offenders.join("\n")).toBe("")
  })

  test("a fill, line or mark is a token too, and a surface stays solid", () => {
    // The text guard above in paint form. A palette shade ignores every look and every contrast
    // check (the runner's online dot shipped emerald-500, the usage ring red-500). A diluted line or
    // ink wash is a value the derivation never measured, and a surface at an alpha lets the
    // ambient texture show through the content it carries. States stay washes over their fill, so
    // `hover:` and `focus-visible:` alphas, brand tints and full-screen overlays are left alone.
    const palette =
      /(?<![\w:-])(?:bg|border|ring|fill|stroke|divide|outline|from|via|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/
    const dilutedLine =
      /(?<![\w-])(?:border|divide|ring)-(?:border|foreground|muted-foreground)\/\d+/
    const dilutedInk = /(?<![\w-])bg-muted-foreground\/\d+/
    const seeThroughSurface =
      /(?<![\w:-])bg-(?:background|card|control|popover)\/\d+(?![^"]*backdrop-blur)/
    const offenders: string[] = []

    for (const file of rendererSources()) {
      const lines = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").split("\n")

      for (const [index, line] of lines.entries()) {
        const found =
          line.match(palette) ??
          line.match(dilutedLine) ??
          line.match(dilutedInk) ??
          line.match(seeThroughSurface)

        if (found) offenders.push(`${file}:${index + 1}: ${found[0]}`)
      }
    }

    expect(offenders.join("\n")).toBe("")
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

    expect(withColors("nord", { ...nord }, "dark")).toEqual({
      preset: "nord",
      colors: null,
      custom: {},
    })
    expect(withColors("nord", { ...nord, contrast: 10 }, "dark").colors).not.toBeNull()
  })

  test("an edit follows its look: switching away and back keeps it", () => {
    const edited = withColors("nord", { ...presetColors("nord", "light"), contrast: 40 }, "light")

    expect(edited.colors?.contrast).toBe(40)

    const moved = withPreset(edited, "gruvbox")

    expect(moved.preset).toBe("gruvbox")
    expect(moved.colors).toBeNull()
    expect(moved.custom.nord?.contrast).toBe(40)

    const back = withPreset(moved, "nord")

    expect(back.colors?.contrast).toBe(40)
    expect(back.custom.gruvbox).toBeUndefined()
  })

  test("an edit parked under one look never shows under another", () => {
    const edited = withColors("nord", { ...presetColors("nord", "light"), contrast: 40 }, "light")
    const moved = withPreset(edited, "gruvbox")

    expect(variantColors(moved, "light")).toEqual(presetColors("gruvbox", "light"))
  })

  test("one edit marks one look in one variant, and its tile previews it", () => {
    const edited = withColors(
      "kriyabot",
      { ...presetColors("kriyabot", "light"), contrast: 40 },
      "light",
    )

    for (const preset of ALL_PRESETS) {
      const expected = preset.id === "kriyabot"

      expect(`${preset.id} ${isLookEdited(edited, preset.id)}`).toBe(`${preset.id} ${expected}`)
    }

    expect(lookColors(edited, DEFAULT_PRESET.id, "light").contrast).toBe(40)
    expect(lookColors(edited, "nord", "light")).toEqual(presetColors("nord", "light"))
  })

  test("a parked edit still marks and previews its own look after another is chosen", () => {
    const edited = withColors(
      "kriyabot",
      { ...presetColors("kriyabot", "light"), contrast: 40 },
      "light",
    )
    const moved = withPreset(edited, "nord")

    expect(isLookEdited(moved, "nord")).toBe(false)
    expect(isLookEdited(moved, "kriyabot")).toBe(true)
    expect(lookColors(moved, "kriyabot", "light").contrast).toBe(40)
    expect(lookColors(moved, "nord", "light")).toEqual(presetColors("nord", "light"))
  })

  test("two looks never share a surface within a perceptible distance", () => {
    // A picker of ten tiles has to read as ten choices. Measured in OKLab, where 0.01 is about the
    // smallest difference a flat field shows, so 0.015 for light surfaces and 0.01 for dark ones
    // keeps every pair apart, and the four light looks that started as the same cream stay apart.
    for (const variant of ["light", "dark"] as const) {
      const minimum = variant === "light" ? 0.015 : 0.01
      const surfaces = ALL_PRESETS.map((preset) => ({
        id: preset.id,
        lab: oklab(preset[variant]!.surface),
      }))

      for (const [index, left] of surfaces.entries()) {
        for (const right of surfaces.slice(index + 1)) {
          const gap = Math.hypot(
            left.lab[0] - right.lab[0],
            left.lab[1] - right.lab[1],
            left.lab[2] - right.lab[2],
          )

          expect(`${left.id} ${right.id} ${gap >= minimum}`).toBe(`${left.id} ${right.id} true`)
        }
      }
    }
  })

  test("presets are distinct looks, each with a code theme to match", () => {
    expect(new Set(ALL_PRESETS.map((preset) => preset.id)).size).toBe(ALL_PRESETS.length)
    expect(presetsFor("light").length).toBe(ALL_PRESETS.length)
    expect(presetsFor("dark").length).toBe(ALL_PRESETS.length)

    for (const preset of ALL_PRESETS) {
      expect(`${preset.id} ${Boolean(preset.code)}`).toBe(`${preset.id} true`)
    }
  })
})

describe("share strings", () => {
  test("a copied theme imports back to the same variant and colours", () => {
    const theme = {
      preset: "gruvbox",
      colors: { ...presetColors("gruvbox", "light"), contrast: 30 },
      custom: {},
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
        custom: {},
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
  expect(
    parseThemeColors(JSON.stringify({ light: { preset: "monokai", colors: null, custom: {} } })),
  ).toEqual(DEFAULT_THEME_COLORS)
})

/** A Tailwind palette shade used as text: a colour the token contract never measured. */
const PALETTE_TEXT =
  /\btext-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/

/** A colour written straight into a text utility, which is a palette shade by another name. */
const TEXT_RAW = /\btext-\[(?:#|rgba?\(|hsla?\(|oklch\(|color:)/i

/** A static opacity: not a variant's, so it fades the element in every state. */
const FADING = /(?<![:\w-])opacity-(\d+)\b/

/** Every colour token a `text-` class can name, read from the stylesheet that authors them. */
function textTokens(): string[] {
  const stylesheet = readFileSync(new URL("../../app/styles/index.css", import.meta.url), "utf8")

  return [...stylesheet.matchAll(/^\s+--color-([a-z0-9-]+):/gmu)]
    .map((match) => match[1] as string)
    .sort((left, right) => right.length - left.length)
}

/**
 * A static opacity under 100 on a line that also names a text colour, which fades that text the
 * way a slash alpha would. A faded element that names no colour is left alone: an icon or a key
 * hint inherits a colour with room to spare, and the guard reads classes, not painted pixels.
 */
function faded(line: string, colour: RegExp): RegExpMatchArray | null {
  const opacity = line.match(FADING)
  const value = Number(opacity?.[1])

  return opacity && value > 0 && value < 100 && colour.test(line) ? opacity : null
}

/** Every view and model file under the renderer, tests excluded: tests name the colours they check. */
function rendererSources(): string[] {
  const root = new URL("../../", import.meta.url).pathname

  return readdirSync(root, { recursive: true })
    .filter((path): path is string => typeof path === "string" && /\.tsx?$/.test(path))
    .filter((path) => !/\.test\.tsx?$/.test(path))
}

/** A colour in OKLab, where a Euclidean distance of 0.01 is about the perceptual floor. */
function oklab(value: string): [number, number, number] {
  const [red, green, blue] = channels(value).map((channel) => {
    const scaled = channel / 255

    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  const light = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue)
  const mid = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue)
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue)

  return [
    0.2104542553 * light + 0.793617785 * mid - 0.0040720468 * short,
    1.9779984951 * light - 2.428592205 * mid + 0.4505937099 * short,
    0.0259040371 * light + 0.7827717662 * mid - 0.808675766 * short,
  ]
}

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
