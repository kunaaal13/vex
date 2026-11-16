import { z } from "zod"

import { THEME_PRESETS } from "./theme-presets"

/**
 * Colour themes: five colours per variant (accent, surface, ink, contrast and three semantic
 * colours) from which every colour token the app reads is derived. The derivation follows the
 * Codex desktop app's chrome themes, so its share strings (`codex-theme-v1:`) import and export.
 * Pure: no DOM, no storage.
 */

export type ThemeVariant = "light" | "dark"

/** The colours a variant's tokens derive from. `contrast` runs 0 (soft) to 100 (crisp). */
export interface ChromeTheme {
  accent: string
  surface: string
  ink: string
  contrast: number
  semanticColors: { diffAdded: string; diffRemoved: string; skill: string }
}

/** A named set of colours, for the variants it has. */
export interface ThemePreset {
  id: string
  label: string
  light?: ChromeTheme
  dark?: ChromeTheme
}

/** One variant's choice: a preset, and the colours when the user changed them (null: as the preset). */
export interface VariantTheme {
  preset: string
  colors: ChromeTheme | null
}

/** The colour themes of both variants on this device. */
export type ThemeColors = Record<ThemeVariant, VariantTheme>

/**
 * Vex's own colours, mirroring the defaults in index.css.
 *
 * One accent, and it is silver. No hue means anything on its own: state is carried by brightness,
 * shape and words. The neutral ramp sits at hue 240 with zero saturation, so the greys read cool
 * and metallic rather than muddy. This is the look the design system was built around; the orange
 * that shipped before it lives on as the `vex-orange` preset.
 */
const VEX_COLORS: Record<ThemeVariant, ChromeTheme> = {
  light: {
    accent: "#8a8a8f",
    surface: "#f7f7f7",
    ink: "#2e2e2e",
    contrast: 0,
    semanticColors: { diffAdded: "#176a30", diffRemoved: "#b42318", skill: "#a07c10" },
  },
  dark: {
    accent: "#c8c8cc",
    surface: "#0a0a0a",
    ink: "#f2f2f2",
    contrast: 0,
    semanticColors: { diffAdded: "#3fb950", diffRemoved: "#f2706b", skill: "#e8c547" },
  },
}

/**
 * Vex's own look; unchanged, the stylesheet's defaults apply as designed. The id stays `kriyabot`:
 * it is written into every stored theme (`ThemeColors`), so renaming it would drop a user's saved
 * choice back to the default on the next launch.
 */
export const DEFAULT_PRESET: ThemePreset = { id: "kriyabot", label: "Vex", ...VEX_COLORS }

/** Every preset, the default first. */
export const ALL_PRESETS: readonly ThemePreset[] = [DEFAULT_PRESET, ...THEME_PRESETS]

export const DEFAULT_THEME_COLORS: ThemeColors = {
  light: { preset: DEFAULT_PRESET.id, colors: null },
  dark: { preset: DEFAULT_PRESET.id, colors: null },
}

/** The presets that have this variant. */
export function presetsFor(variant: ThemeVariant): ThemePreset[] {
  return ALL_PRESETS.filter((preset) => preset[variant])
}

/** A preset's colours for a variant; the default's when the preset lacks it. */
export function presetColors(presetId: string, variant: ThemeVariant): ChromeTheme {
  const preset = ALL_PRESETS.find((candidate) => candidate.id === presetId)

  return preset?.[variant] ?? VEX_COLORS[variant]
}

/** Whether two colour sets are the same colours. */
export function sameColors(left: ChromeTheme, right: ChromeTheme): boolean {
  return (
    left.accent === right.accent &&
    left.surface === right.surface &&
    left.ink === right.ink &&
    left.contrast === right.contrast &&
    left.semanticColors.diffAdded === right.semanticColors.diffAdded &&
    left.semanticColors.diffRemoved === right.semanticColors.diffRemoved &&
    left.semanticColors.skill === right.semanticColors.skill
  )
}

/** A variant with these colours: unchanged (null) when they are exactly its preset's. */
export function withColors(
  preset: string,
  colors: ChromeTheme,
  variant: ThemeVariant,
): VariantTheme {
  return { preset, colors: sameColors(colors, presetColors(preset, variant)) ? null : colors }
}

/** The colours a variant shows: the user's, or its preset's. */
export function variantColors(theme: VariantTheme, variant: ThemeVariant): ChromeTheme {
  return theme.colors ?? presetColors(theme.preset, variant)
}

/**
 * The CSS custom properties a variant sets on <html>, or null when it is Vex's own look
 * unchanged (the stylesheet's defaults then apply, exactly as designed).
 */
export function themeVariables(theme: VariantTheme, variant: ThemeVariant): ThemeVariables | null {
  if (theme.preset === DEFAULT_PRESET.id && theme.colors === null) return null

  return deriveVariables(variantColors(theme, variant), variant)
}

// ─── Share strings ────────────────────────────────────────────────────────

const SHARE_PREFIX = "codex-theme-v1:"

/** A variant's colours as a share string the Codex app (and this one) can import. */
export function themeShareString(theme: VariantTheme, variant: ThemeVariant): string {
  const colors = variantColors(theme, variant)

  // Codex knows its own catalog's ids; Vex's default shares as Codex's.
  const codeThemeId = theme.preset === DEFAULT_PRESET.id ? "codex" : theme.preset

  return `${SHARE_PREFIX}${JSON.stringify({
    codeThemeId,
    theme: {
      accent: colors.accent,
      contrast: colors.contrast,
      fonts: { code: null, ui: null },
      ink: colors.ink,
      opaqueWindows: false,
      semanticColors: colors.semanticColors,
      surface: colors.surface,
    },
    variant,
  })}`
}

/** A share string's variant and colours, or why it cannot be read. Fonts and window material are ignored. */
export function parseThemeShareString(
  raw: string,
): { variant: ThemeVariant; theme: VariantTheme } | { error: string } {
  const value = raw.trim()

  if (!value.startsWith(SHARE_PREFIX)) return { error: `A theme starts with ${SHARE_PREFIX}` }

  const body = value.slice(SHARE_PREFIX.length)
  const payload = SharePayload.safeParse(body.startsWith("{") ? body : safeDecode(body))

  if (!payload.success) return { error: "This theme is not complete." }

  const variant = ShareVariant.safeParse(payload.data.variant)

  if (!variant.success) return { error: "A theme is light or dark." }

  const colors = StoredChromeTheme.safeParse(payload.data.theme)

  if (!colors.success) return { error: "This theme's colours are not valid." }

  const id = payload.data.codeThemeId
  const preset = ALL_PRESETS.find((candidate) => candidate.id === id.toLowerCase())

  return {
    variant: variant.data,
    theme: { preset: preset?.id ?? DEFAULT_PRESET.id, colors: colors.data },
  }
}

/** Stored colour themes, falling back to the defaults for anything missing or invalid. */
export function parseThemeColors(raw: string | null): ThemeColors {
  const stored = StoredThemeColors.safeParse(raw)

  if (!stored.success) return DEFAULT_THEME_COLORS

  return {
    light: variantTheme(stored.data.light, "light"),
    dark: variantTheme(stored.data.dark, "dark"),
  }
}

function variantTheme(stored: StoredVariantTheme | null, variant: ThemeVariant): VariantTheme {
  if (!stored) return DEFAULT_THEME_COLORS[variant]

  const known = presetsFor(variant).some((preset) => preset.id === stored.preset)
  const preset = known ? stored.preset : DEFAULT_PRESET.id

  return stored.colors ? withColors(preset, stored.colors, variant) : { preset, colors: null }
}

const HEX = /^#[0-9a-f]{6}$/i

/** Whether a value is a 6-digit hex colour (`#rrggbb`). */
export function isHexColor(value: string): boolean {
  return HEX.test(value)
}

/** A `#rrggbb` colour, trimmed and lowercased. */
const HexColor = z.string().trim().regex(HEX).toLowerCase()

/** A theme's colours as stored or shared; other fields (fonts, window material) are dropped. */
const StoredChromeTheme = z.object({
  accent: HexColor,
  surface: HexColor,
  ink: HexColor,
  contrast: z.int().min(0).max(100),
  semanticColors: z.object({ diffAdded: HexColor, diffRemoved: HexColor, skill: HexColor }),
})

/** JSON text, parsed; text that is not JSON fails. */
const JsonText = z.string().transform((text, context) => {
  try {
    return z.json().parse(JSON.parse(text))
  } catch {
    context.addIssue({ code: "custom", message: "Not JSON" })

    return z.NEVER
  }
})

/** One stored variant: invalid colours read as none (the preset's own). */
const StoredVariantTheme = z.object({
  preset: z.string(),
  colors: StoredChromeTheme.nullable().catch(null),
})

type StoredVariantTheme = z.infer<typeof StoredVariantTheme>

/** The stored colour themes: a missing or invalid variant reads as null (its default). */
const StoredThemeColors = JsonText.pipe(
  z.object({
    light: StoredVariantTheme.nullable().catch(null),
    dark: StoredVariantTheme.nullable().catch(null),
  }),
)

/** A share string's JSON: the variant and colours are checked one at a time for their own error. */
const SharePayload = JsonText.pipe(
  z.object({ variant: z.json(), theme: z.json(), codeThemeId: z.string().catch("") }),
)

const ShareVariant = z.enum(["light", "dark"])

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return ""
  }
}

// ─── Derivation ───────────────────────────────────────────────────────────

type Rgb = { red: number; green: number; blue: number }

const BLACK: Rgb = { red: 0, green: 0, blue: 0 }
const WHITE: Rgb = { red: 255, green: 255, blue: 255 }
const WARNING: Record<ThemeVariant, string> = { light: "#9a6700", dark: "#d29922" }

/**
 * The wash strengths over a theme's own surface, from vex-old-old's `index.css`.
 *
 * Vex is one sheet with hairlines, not a stack of tonal planes: the rail and the page are the same
 * tone, and every state is a wash of the ink over it. These are the reference's own percentages.
 *
 *   surface   a raised panel          ink 3%   (solid)
 *   muted     skeleton bones          ink 6%   (solid)
 *   hover     every hover row         ink 6%   (wash)
 *   selected  the current row         ink 9%   (wash)
 *   selection an active selection     ink 13%  (wash)
 *   hairline  borders and dividers    ink 18% light · 14% dark
 *   popover   floating menus          ink 6% over the surface (solid)
 */
interface WashStrengths {
  surface: number
  muted: number
  hover: number
  selected: number
  selection: number
  hairline: number
  popover: number
}

const WASH: Record<ThemeVariant, WashStrengths> = {
  light: {
    surface: 0.03,
    muted: 0.06,
    hover: 0.06,
    selected: 0.09,
    selection: 0.13,
    hairline: 0.18,
    popover: 0,
  },
  dark: {
    surface: 0.03,
    muted: 0.06,
    hover: 0.06,
    selected: 0.09,
    selection: 0.13,
    hairline: 0.14,
    popover: 0.06,
  },
}

/**
 * How far the contrast slider pushes the washes apart.
 *
 * The washes are calibrated at contrast 0 — the value Vex's own preset uses — so the multiplier is
 * exactly 1 there and the derivation reproduces the stylesheet. The slider widens them from there,
 * up to 1.5 at 100.
 */
function washScale(contrast: number): number {
  return 1 + contrast / 200
}

/** The colour tokens a theme sets, by custom property name. */
export type ThemeVariables = ReturnType<typeof deriveVariables>

/** Derives theme-specific colours; shared semantic hues stay in the stylesheet. */
export function deriveVariables(colors: ChromeTheme, variant: ThemeVariant) {
  const surface = parseHex(colors.surface)
  const ink = parseHex(colors.ink)
  const light = variant === "light"
  const { diffAdded, diffRemoved, skill } = colors.semanticColors

  // The washes, scaled by the contrast slider. Everything is a mix of the ink over the theme's own
  // surface, which is what keeps a custom theme reading as one sheet rather than a stack of planes.
  const wash = WASH[variant]
  const scale = washScale(colors.contrast)
  const step = (alpha: number) => mix(surface, ink, Math.min(1, Math.max(0, alpha * scale)))

  const raised = formatHex(step(wash.surface))
  const washInk = (alpha: number) => rgba(ink, Math.min(1, alpha * scale))
  const hover = washInk(wash.hover)
  const selected = washInk(wash.selected)

  // Light popovers are the page itself; dark ones lift a step so they clear the page they open over.
  const popover = light ? colors.surface : formatHex(step(wash.popover))

  const control = colors.surface

  const border = washInk(wash.hairline)
  const textSecondary = rgba(ink, Math.min(1, (light ? 0.78 : 0.62) + colors.contrast * 0.001))
  const textTertiary = rgba(ink, Math.min(1, (light ? 0.5 : 0.42) + colors.contrast * 0.001))

  // Skeleton bones sit a step above the surface, so they stay visible on the rail they load in.
  const muted = formatHex(step(wash.muted))
  const warning = readableOnSurface(parseHex(WARNING[variant]), surface)
  const warningTint = mix(surface, warning, 0.16)
  const warningText = readableOnSurface(warning, warningTint, 4.55)

  // Text on a brand tint needs to be darker than the silver used for fills and the logo.
  const brand = parseHex(colors.accent)
  const brandTint = mix(surface, brand, 0.12)
  const brandText = readableOnSurface(brand, brandTint, 4.55)

  return {
    "--background": colors.surface,
    "--foreground": colors.ink,
    "--card": colors.surface,
    "--card-foreground": colors.ink,
    "--popover": popover,
    "--popover-foreground": colors.ink,
    "--primary": colors.ink,
    "--primary-foreground": colors.surface,
    "--secondary": raised,
    "--secondary-foreground": colors.ink,
    "--muted": muted,
    "--muted-foreground": textSecondary,
    "--accent": selected,
    "--accent-foreground": colors.ink,
    "--destructive": diffRemoved,
    "--destructive-foreground": onFill(parseHex(diffRemoved)),
    "--border": border,
    "--input": border,
    "--ring": washInk(light ? 0.55 : 0.45),
    "--brand": colors.accent,
    "--brand-text": formatHex(brandText),
    "--accent-tint": muted,
    "--control": control,
    "--border-light": washInk(0.14),
    "--border-heavy": washInk(0.26),
    "--hover": hover,
    "--hover-strong": washInk(wash.selection),
    "--selection": washInk(wash.selection),
    "--selection-hover": washInk(0.2),
    "--selection-emphasis": washInk(0.26),
    "--text-secondary": textSecondary,
    "--text-tertiary": textTertiary,
    "--success": diffAdded,
    "--success-foreground": onFill(parseHex(diffAdded)),
    "--warning": formatHex(warning),
    "--warning-text": formatHex(warningText),
    "--warning-foreground": onFill(warning),
    "--skill": skill,
    "--app-shell": colors.surface,
    "--app-content": colors.surface,
    "--app-inset-border-hover": washInk(light ? 0.45 : 0.26),
    "--sidebar": colors.surface,
    "--sidebar-foreground": colors.ink,
    "--sidebar-primary": colors.ink,
    "--sidebar-primary-foreground": colors.surface,
    "--sidebar-accent": hover,
    "--sidebar-accent-foreground": colors.ink,
    "--sidebar-selected": selected,
    "--user-message": hover,
    "--chat-code-surface": hover,
    "--composer-surface": colors.surface,
    "--composer-focus-border": washInk(0.26),
  }
}

function parseHex(value: string): Rgb {
  const hex = value.slice(1)

  return {
    red: Number.parseInt(hex.slice(0, 2), 16),
    green: Number.parseInt(hex.slice(2, 4), 16),
    blue: Number.parseInt(hex.slice(4, 6), 16),
  }
}

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  const share = Math.min(1, Math.max(0, amount))
  const channel = (a: number, b: number) => Math.round(a + (b - a) * share)

  return {
    red: channel(from.red, to.red),
    green: channel(from.green, to.green),
    blue: channel(from.blue, to.blue),
  }
}

function linearChannel(value: number): number {
  const srgb = value / 255

  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

function luminance(color: Rgb): number {
  return (
    linearChannel(color.red) * 0.2126 +
    linearChannel(color.green) * 0.7152 +
    linearChannel(color.blue) * 0.0722
  )
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a)
  const second = luminance(b)

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** Choose ink by the fill, not by the page behind it. */
function onFill(fill: Rgb): string {
  return contrastRatio(fill, BLACK) >= contrastRatio(fill, WHITE) ? "#000000" : "#ffffff"
}

/** Keep the existing semantic hue where it reads; otherwise move it toward the clearer extreme. */
function readableOnSurface(color: Rgb, surface: Rgb, minimum = 4.5): Rgb {
  if (contrastRatio(color, surface) >= minimum) return color

  const target = contrastRatio(BLACK, surface) >= contrastRatio(WHITE, surface) ? BLACK : WHITE
  let low = 0
  let high = 1

  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2

    if (contrastRatio(mix(color, target, middle), surface) >= minimum) high = middle
    else low = middle
  }

  return mix(color, target, high)
}

function formatHex(color: Rgb): string {
  const part = (value: number) => value.toString(16).padStart(2, "0")

  return `#${part(color.red)}${part(color.green)}${part(color.blue)}`
}

function rgba(color: Rgb, alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha))

  return `rgb(${color.red} ${color.green} ${color.blue} / ${Number(clamped.toFixed(3))})`
}
