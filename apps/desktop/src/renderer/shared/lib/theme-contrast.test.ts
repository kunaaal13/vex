import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

import { ALL_PRESETS, deriveVariables, type ThemeVariant } from "./theme-tokens"

/**
 * The contrast contract over every fill text and controls land on, in every shipped look and both
 * variants: washes are composited over the fill they render on, so the ratio is the painted one.
 *
 * Text clears 4.5:1 on the page, a raised card, a muted bone, a menu, and the hover and selected
 * washes over each of those; text on a semantic tint clears 4.5:1 wherever the tint is laid. A
 * control's own edge, the focus ring, a slider's fill and its thumb clear 3:1.
 */

type Channels = [number, number, number]

/** One rendered pair: what is read, what it is read against, and the floor it must clear. */
interface Pair {
  label: string
  ink: Channels
  fill: Channels
  minimum: number
}

/** Text that can sit on any fill: both levels and every semantic hue a label is drawn in. */
const TEXT = [
  "--foreground",
  "--muted-foreground",
  "--destructive",
  "--success",
  "--warning",
  "--warning-text",
  "--info",
  "--link",
  "--skill",
  "--status-neutral",
  "--brand-text",
]

/** Each semantic tint, and the hue its own text is drawn in. */
const TINTS = [
  ["--destructive-tint", "--destructive"],
  ["--success-tint", "--success"],
  ["--warning-tint", "--warning-text"],
  ["--info-tint", "--info"],
] as const

const VARIANTS: ThemeVariant[] = ["light", "dark"]

describe("contrast on every fill", () => {
  const measured = ALL_PRESETS.flatMap((preset) =>
    VARIANTS.flatMap((variant) => {
      const colors = preset[variant]

      return colors ? themePairs(deriveVariables(colors, variant), `${preset.id}/${variant}`) : []
    }),
  )

  test("covers all 22 looks", () => {
    expect(ALL_PRESETS.length * VARIANTS.length).toBe(22)
    expect(measured.length).toBeGreaterThan(22 * 100)
  })

  test("every pair clears its floor", () => {
    const failures = measured.flatMap((pair) => {
      const ratio = contrastRatio(pair.ink, pair.fill)

      return ratio >= pair.minimum ? [] : [`${pair.label}: ${ratio.toFixed(2)} < ${pair.minimum}`]
    })

    expect(failures.join("\n")).toBe("")
  })
})

test("the stylesheet exposes the agreed token names as Tailwind colours, shadows and curves", () => {
  const stylesheet = readFileSync(new URL("../../app/styles/index.css", import.meta.url), "utf8")

  for (const name of [
    "--color-success-tint",
    "--color-warning-tint",
    "--color-info-tint",
    "--color-destructive-tint",
    "--color-success-edge",
    "--color-warning-edge",
    "--color-info-edge",
    "--color-destructive-edge",
    "--color-control-edge",
    "--color-selected",
    "--color-scrim",
    "--color-brand-fill",
    "--shadow-popover",
    "--shadow-dialog",
    "--ease-out",
    "--ease-in-out",
    "--ease-sheet",
    "--ease-snap",
    "--motion-press",
    "--motion-hover",
    "--motion-popover",
    "--motion-exit",
    "--motion-dialog",
    "--motion-sheet",
    "--motion-push",
    "--motion-pop",
  ]) {
    expect(`${name} ${stylesheet.includes(`${name}:`)}`).toBe(`${name} true`)
  }
})

/** Every rendered pair one theme promises, labelled with the look it came from. */
function themePairs(variables: Record<string, string>, look: string): Pair[] {
  const read = (name: string) => {
    const value = variables[name]

    if (value === undefined) throw new Error(`${look} is missing ${name}`)

    return value
  }
  const page = solid(read("--background"))
  const over = (name: string, base: Channels) => composite(read(name), base)
  const bases = {
    page,
    card: over("--card", page),
    menu: over("--popover", page),
  }
  const fills: [string, Channels][] = [
    ["page", page],
    ["card", bases.card],
    ["muted", over("--muted", page)],
    ["menu", bases.menu],
    ["sidebar-selected", over("--sidebar-selected", page)],
    ["user-message", over("--user-message", page)],
    ["code", over("--chat-code-surface", page)],
  ]

  for (const [base, fill] of Object.entries(bases)) {
    fills.push([`hover over ${base}`, over("--hover", fill)])
    fills.push([`selected over ${base}`, over("--accent", fill)])
  }

  const pairs: Pair[] = []
  const add = (label: string, ink: Channels, fill: Channels, minimum: number) =>
    pairs.push({ label: `${look} ${label}`, ink, fill, minimum })

  for (const name of TEXT) {
    for (const [where, fill] of fills) add(`${name} on ${where}`, over(name, fill), fill, 4.5)
  }

  for (const [tint, text] of TINTS) {
    for (const [base, fill] of Object.entries(bases)) {
      const tinted = over(tint, fill)

      for (const name of [text, "--foreground", "--muted-foreground"]) {
        add(`${name} on ${tint} over ${base}`, over(name, tinted), tinted, 4.5)
      }
    }
  }

  // A control's edge and the focus ring are read on the fill they are drawn over. A pressed
  // segment is the selected wash over its raised group, so its edge is in this list too.
  for (const name of ["--input", "--ring"]) {
    for (const [where, fill] of fills) add(`${name} on ${where}`, over(name, fill), fill, 3)
  }

  // The field ring is the foreground, inset in the field's own fill.
  add("field ring on control", over("--foreground", page), over("--control", page), 3)

  // A slider: the fill against the track it fills, and the thumb's edge against the track it rides.
  const track = over("--track", page)

  add("--brand-fill on --track", over("--brand-fill", page), track, 3)
  add("--thumb on --track", over("--thumb", page), track, 3)

  return pairs
}

/** A `#rrggbb` colour as channels. */
function solid(value: string): Channels {
  const hex = value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)

  if (!hex) throw new Error(`not a solid colour: ${value}`)

  return [byte(hex[1]), byte(hex[2]), byte(hex[3])]
}

/** Two hex digits as a channel. */
function byte(digits: string | undefined): number {
  return Number.parseInt(digits ?? "", 16)
}

/** A token (`#rrggbb` or `rgb(r g b / a)`) painted over `base`, rounded to whole channels. */
function composite(value: string, base: Channels): Channels {
  const rgb = value.match(/^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/)

  if (!rgb) return solid(value)

  const alpha = Number(rgb[4])
  const paint = (channel: string | undefined, under: number) =>
    Math.round(Number(channel) * alpha + under * (1 - alpha))

  return [paint(rgb[1], base[0]), paint(rgb[2], base[1]), paint(rgb[3], base[2])]
}

function contrastRatio(a: Channels, b: Channels): number {
  const first = luminance(a)
  const second = luminance(b)

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

function luminance([red, green, blue]: Channels): number {
  return linear(red) * 0.2126 + linear(green) * 0.7152 + linear(blue) * 0.0722
}

function linear(channel: number): number {
  const scaled = channel / 255

  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
}
