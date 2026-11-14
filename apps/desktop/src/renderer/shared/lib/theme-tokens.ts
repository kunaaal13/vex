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
    surface: "#ffffff",
    ink: "#0d0d0d",
    contrast: 0,
    semanticColors: { diffAdded: "#047a32", diffRemoved: "#e02e2a", skill: "#751ed9" },
  },
  dark: {
    accent: "#c8c8cc",
    surface: "#111111",
    ink: "#fcfcfc",
    contrast: 0,
    semanticColors: { diffAdded: "#00a240", diffRemoved: "#e02e2a", skill: "#b06dff" },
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

/** Warning stays amber in every theme; darker on light so its text keeps its contrast. */
const WARNING: Record<ThemeVariant, string> = { light: "#a14a04", dark: "#f5b44a" }

/** The contrast slider's curve: its value at these points matches the original look. */
const CONTRAST_BASELINE: Record<ThemeVariant, number> = { light: 45, dark: 60 }
const SURFACE_UNDER_ALPHA: Record<ThemeVariant, number> = { light: 0.04, dark: 0.16 }
const SURFACE_UNDER_STEP: Record<ThemeVariant, number> = { light: 0.0012, dark: 0.0015 }
const PANEL_ALPHA: Record<ThemeVariant, number> = { light: 0.18, dark: 0.03 }
const PANEL_STEP: Record<ThemeVariant, number> = { light: 0.008, dark: 0.03 }

/** The colour tokens a theme sets, by custom property name. */
export type ThemeVariables = ReturnType<typeof deriveVariables>

/** Every colour token in index.css that a theme sets, from its five colours. */
export function deriveVariables(colors: ChromeTheme, variant: ThemeVariant) {
  const contrast = contrastStrength(colors.contrast, variant)
  const surface = parseHex(colors.surface)
  const ink = parseHex(colors.ink)
  const accent = parseHex(colors.accent)
  const light = variant === "light"
  const { diffAdded, diffRemoved, skill } = colors.semanticColors

  const surfaceUnderMix =
    SURFACE_UNDER_ALPHA[variant] +
    (colors.contrast - CONTRAST_BASELINE[variant]) * SURFACE_UNDER_STEP[variant]

  const surfaceUnder = formatHex(mix(surface, light ? ink : BLACK, surfaceUnderMix))

  const panel = formatHex(
    mix(surface, light ? WHITE : ink, PANEL_ALPHA[variant] + contrast * PANEL_STEP[variant]),
  )

  const control = light
    ? mix(surface, WHITE, 0.09 + contrast * 0.04)
    : mix(surface, ink, 0.06 + contrast * 0.05)

  const elevatedPrimary = light
    ? mix(surface, WHITE, 0.16 + contrast * 0.12)
    : mix(surface, ink, 0.08 + contrast * 0.08)

  // Dark themes brighten accent text and focus rings toward white, so they read on near-black.
  const focus = mix(accent, WHITE, 0.3 + contrast * 0.15)
  const accentText = light ? colors.accent : formatRgb(focus)

  const accentTint = light
    ? formatHex(mix(surface, accent, 0.11 + contrast * 0.04))
    : formatHex(mix(BLACK, accent, 0.2 + contrast * 0.08))

  const subtle = rgba(ink, light ? 0.03 : 0.04 + contrast * 0.02)
  const hover = rgba(ink, light ? 0.03 : 0.06 + contrast * 0.03)
  const hoverStrong = rgba(ink, light ? 0.08 + contrast * 0.04 : 0.05 + contrast * 0.03)
  const border = rgba(ink, (light ? 0.09 : 0.1) + contrast * 0.04)
  const textSecondary = rgba(ink, 0.65 + contrast * 0.1)
  const textTertiary = rgba(ink, light ? 0.45 + contrast * 0.1 : 0.42 + contrast * 0.13)

  const focusBorder = formatHex(
    mix(
      parseHex(panel),
      light ? ink : WHITE,
      light ? 0.1 + contrast * 0.05 : 0.12 + contrast * 0.06,
    ),
  )

  return {
    "--background": colors.surface,
    "--foreground": colors.ink,
    "--card": panel,
    "--card-foreground": colors.ink,
    "--popover": formatRgb(elevatedPrimary),
    "--popover-foreground": colors.ink,
    "--primary": colors.ink,
    "--primary-foreground": colors.surface,
    "--secondary": subtle,
    "--secondary-foreground": light
      ? colors.ink
      : formatHex(mix(ink, surface, 0.7 + contrast * 0.1)),
    "--muted": rgba(ink, light ? 0.04 : 0.02 + contrast * 0.02),
    "--muted-foreground": textSecondary,
    "--accent": hover,
    "--accent-foreground": colors.ink,
    "--destructive": diffRemoved,
    "--destructive-foreground": colors.surface,
    "--border": border,
    "--input": border,
    "--ring": light ? colors.accent : rgba(focus, 0.7 + contrast * 0.1),
    "--brand": colors.accent,
    "--accent-tint": accentTint,
    "--link": accentText,
    "--control": formatRgb(control),
    "--border-light": rgba(ink, (light ? 0.07 : 0.06) + contrast * 0.02),
    "--border-heavy": rgba(ink, (light ? 0.09 : 0.16) + contrast * 0.06),
    "--hover": hover,
    "--hover-strong": hoverStrong,
    "--text-secondary": textSecondary,
    "--text-tertiary": textTertiary,
    "--success": diffAdded,
    "--success-foreground": colors.surface,
    "--warning": WARNING[variant],
    "--warning-foreground": colors.surface,
    "--info": colors.accent,
    "--info-foreground": accentText,
    "--skill": skill,
    "--app-shell": surfaceUnder,
    "--app-content": colors.surface,
    "--sidebar": colors.surface,
    "--sidebar-foreground": colors.ink,
    "--sidebar-primary": colors.ink,
    "--sidebar-primary-foreground": colors.surface,
    "--sidebar-accent": hover,
    "--sidebar-accent-foreground": colors.ink,
    "--sidebar-selected": hoverStrong,
    "--user-message": subtle,
    "--chat-code-surface": subtle,
    "--composer-surface": light
      ? `color-mix(in oklab, ${rgba(control, 0.96)} 90%, transparent)`
      : formatRgb(control),
    "--composer-focus-border": focusBorder,
  }
}

/** The contrast slider (0–100) as a mixing strength, on the original curve. */
function contrastStrength(value: number, variant: ThemeVariant): number {
  const baseline = CONTRAST_BASELINE[variant]
  const ratio = baseline / 100
  const curved = value / 100 + ((value - baseline) / 60) * 0.7

  if (value <= baseline) return curved

  return ratio + (curved - ratio) * 2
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

function formatHex(color: Rgb): string {
  const part = (value: number) => value.toString(16).padStart(2, "0")

  return `#${part(color.red)}${part(color.green)}${part(color.blue)}`
}

function formatRgb(color: Rgb): string {
  return `rgb(${color.red} ${color.green} ${color.blue})`
}

function rgba(color: Rgb, alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha))

  return `rgb(${color.red} ${color.green} ${color.blue} / ${Number(clamped.toFixed(3))})`
}
