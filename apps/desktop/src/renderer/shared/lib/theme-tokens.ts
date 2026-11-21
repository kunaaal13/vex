import { z } from "zod"

import type { CodeThemeId } from "./code-theme"
import { THEME_PRESETS } from "./theme-presets"

/**
 * The theme contract: five colours per variant (accent, surface, ink, contrast and three semantic
 * colours) from which every colour token the app reads is derived. Presets declare those five; the
 * derivation owns the rest, and guarantees the contrast pairs in `deriveVariables`.
 *
 * The format follows the Codex desktop app's chrome themes, so its share strings
 * (`codex-theme-v1:`) import and export. Pure: no DOM, no storage.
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

/** A named look: its two variants, and the code theme its scheme pairs with. */
export interface ThemePreset {
  id: string
  label: string
  light?: ChromeTheme
  dark?: ChromeTheme
  code?: CodeThemeId
}

/**
 * One variant's choice: a look, the colours when the user changed them (null: as the look), and the
 * edits parked for the looks they are not showing, so choosing another look and coming back keeps
 * them.
 */
export interface VariantTheme {
  preset: string
  colors: ChromeTheme | null
  custom: Record<string, ChromeTheme>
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
export const DEFAULT_PRESET: ThemePreset = {
  id: "kriyabot",
  label: "Vex",
  ...VEX_COLORS,
  code: "pierre",
}

/** Every preset, the default first. */
export const ALL_PRESETS: readonly ThemePreset[] = [DEFAULT_PRESET, ...THEME_PRESETS]

export const DEFAULT_THEME_COLORS: ThemeColors = {
  light: { preset: DEFAULT_PRESET.id, colors: null, custom: {} },
  dark: { preset: DEFAULT_PRESET.id, colors: null, custom: {} },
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
  return {
    preset,
    colors: sameColors(colors, presetColors(preset, variant)) ? null : colors,
    custom: {},
  }
}

/** One variant showing `preset`, with the edit it already had for that look, if any. */
export function withPreset(theme: VariantTheme, preset: string): VariantTheme {
  const custom = { ...theme.custom }

  if (theme.colors) custom[theme.preset] = theme.colors
  else delete custom[theme.preset]

  return { preset, colors: custom[preset] ?? null, custom }
}

/** The colours a variant shows: the user's, or its preset's. */
export function variantColors(theme: VariantTheme, variant: ThemeVariant): ChromeTheme {
  return theme.colors ?? presetColors(theme.preset, variant)
}

/**
 * The colours a variant shows for one look in the picker: its own edit when it is showing that
 * look, the edit parked for it otherwise, and the look's own colours when there is neither. A
 * preview reads this, so a tile shows the colours its look would apply.
 */
export function lookColors(
  theme: VariantTheme,
  preset: string,
  variant: ThemeVariant,
): ChromeTheme {
  return lookEdit(theme, preset) ?? presetColors(preset, variant)
}

/** Whether this variant's colours for one look are the user's rather than the look's own. */
export function isLookEdited(theme: VariantTheme, preset: string): boolean {
  return lookEdit(theme, preset) !== null
}

function lookEdit(theme: VariantTheme, preset: string): ChromeTheme | null {
  if (theme.preset === preset) return theme.colors

  return theme.custom[preset] ?? null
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
    theme: { preset: preset?.id ?? DEFAULT_PRESET.id, colors: colors.data, custom: {} },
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
  const colors = stored.colors
    ? { ...stored.colors, ink: readableInk(stored.colors, variant) }
    : null

  return { preset, colors, custom: knownEdits(stored.custom, variant) }
}

/** The parked edits for looks this variant has, ignoring the rest. */
function knownEdits(
  custom: Record<string, ChromeTheme>,
  variant: ThemeVariant,
): Record<string, ChromeTheme> {
  const known = new Set(presetsFor(variant).map((preset) => preset.id))

  return Object.fromEntries(Object.entries(custom).filter(([id]) => known.has(id)))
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
  custom: z.record(z.string(), StoredChromeTheme).catch({}),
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

/**
 * Hues the contract owns instead of the preset. Warning and info mean the same thing in every
 * scheme, so a preset moves the surface they sit on, not the meaning they carry. Each is shifted
 * toward the clearer extreme when the chosen surface cannot carry it.
 */
const FIXED_HUES: Record<ThemeVariant, { warning: string; info: string }> = {
  light: { warning: "#9a6700", info: "#0a6ec4" },
  dark: { warning: "#d29922", info: "#7dd3fc" },
}

/**
 * How strongly a semantic hue tints the fill under it (a badge, a status row, a warning tray), and
 * how strongly it draws that tint's border. Text on a tint is measured at this strength.
 */
const TINT: Record<ThemeVariant, number> = { light: 0.1, dark: 0.16 }
const TINT_EDGE = 0.36

/**
 * How far each wash sits from the surface, as a share of the ink.
 *
 * Vex is one sheet with hairlines, not a stack of tonal planes: the rail and the page are the same
 * tone, and every state is a wash of the ink over it.
 *
 *   raised     card and control fills    ink 3%
 *   muted      skeleton bones, pills     ink 6%
 *   hover      every hover row           ink 6%
 *   selected   the current row           ink 9%
 *   selection  an active selection       ink 13%
 *   track      slider and progress rails ink 14%
 *   hairline   dividers                  ink 18% light · 14% dark
 *   popover    floating menus            ink 6% over the surface (solid)
 *   text       secondary text            ink 78% light · 62% dark
 */
interface WashStrengths {
  surface: number
  muted: number
  hover: number
  selected: number
  selection: number
  track: number
  hairline: number
  popover: number
  text: number
}

const WASH: Record<ThemeVariant, WashStrengths> = {
  light: {
    surface: 0.03,
    muted: 0.06,
    hover: 0.06,
    selected: 0.09,
    selection: 0.13,
    track: 0.14,
    hairline: 0.18,
    popover: 0,
    text: 0.78,
  },
  dark: {
    surface: 0.03,
    muted: 0.06,
    hover: 0.06,
    selected: 0.09,
    selection: 0.13,
    track: 0.14,
    hairline: 0.14,
    popover: 0.06,
    text: 0.62,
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

/**
 * Every colour token in the app, from one theme's five colours.
 *
 * Two rules make the set coherent, and both are enforced by `theme-tokens.test.ts` for every
 * shipped preset:
 *
 *   text clears AA (4.5:1) on every fill it can land on, at both sizes
 *   every line that draws a control's boundary, and the focus ring, clear 3:1
 *
 * The page's own text and background are the exception a person types themselves, so that pair is
 * lifted to AA here rather than only in the editor (`readableInk`).
 *
 * Surfaces are solid colours, not alpha, so a card or a menu stays opaque over the ambient texture.
 * States (hover, selection) stay washes, because they stack over whatever fill they sit on.
 */
export function deriveVariables(colors: ChromeTheme, variant: ThemeVariant) {
  const surface = parseHex(colors.surface)
  // The pair a person reads is typed into a text field, so the ink is lifted to clear AA on the
  // page before anything derives from it: a theme can never hide the settings that would fix it.
  // Body text also lands on the semantic tints, which follow the ink, so it is lifted until it
  // clears those too.
  let foreground = readableInk(colors, variant)

  for (let pass = 0; pass < 4; pass++) {
    const { textFills, tintFills } = semanticSet(colors, parseHex(foreground), variant)
    const lifted = formatHex(
      readableWhere(parseHex(foreground), surface, () => [...textFills, ...tintFills]),
    )

    if (lifted === foreground) break

    foreground = lifted
  }

  const ink = parseHex(foreground)
  const light = variant === "light"
  const strengths = WASH[variant]
  const scale = washScale(colors.contrast)

  const wash = (alpha: number) => Math.min(1, alpha * scale)

  /** A solid fill: the ink mixed into the surface, so nothing behind it shows through. */
  const fill = (alpha: number) => formatHex(mix(surface, ink, wash(alpha)))

  /** A state wash: the ink at an alpha, for fills that sit over another surface. */
  const layer = (alpha: number) => rgba(ink, wash(alpha))

  const raised = fill(strengths.surface)
  const muted = fill(strengths.muted)
  const track = fill(strengths.track)
  const popover = light ? colors.surface : fill(strengths.popover)
  const { textFills, tintFills, destructive, success, skill, warning, info } = semanticSet(
    colors,
    ink,
    variant,
  )

  // A little over AA, so a rounded hex value cannot land a hair under it. Secondary text also sits
  // on the semantic tints (a warning tray, a status row), so those are measured too.
  const textSecondary = readableWash(surface, ink, strengths.text, 4.55, [
    ...textFills,
    ...tintFills,
  ])

  const brandTint = mix(surface, parseHex(colors.accent), 0.12)
  const brandText = formatHex(
    readableAgainst(parseHex(colors.accent), [brandTint, ...textFills], 4.55),
  )
  // The filled part of a slider: the accent, moved until it stands 3:1 off the track it fills.
  const brandFill = formatHex(readableAgainst(parseHex(colors.accent), [parseHex(track)], 3.05))

  /** The subtlest line of the ink that clears `minimum` against every fill in `fills`. */
  const line = (minimum: number, fills: Rgb[]) =>
    rgba(ink, Math.max(...fills.map((under) => lineAlpha(under, ink, minimum))))

  /** A hue laid over whatever fill it sits on: the tint and the edge drawn around it. */
  const tint = (hue: string) => rgba(parseHex(hue), TINT[variant])
  const tintEdge = (hue: string) => rgba(parseHex(hue), TINT_EDGE)

  return {
    "--background": colors.surface,
    "--foreground": foreground,

    // Raised surfaces. Solid, so content keeps a stable backdrop over the ambient texture.
    "--card": raised,
    "--card-foreground": foreground,
    "--secondary": raised,
    "--secondary-foreground": foreground,
    "--control": raised,
    "--popover": popover,
    "--popover-foreground": foreground,
    "--muted": muted,
    "--track": track,

    // Text. Two levels: this one and --foreground.
    "--muted-foreground": textSecondary,

    // Actions.
    "--primary": foreground,
    "--primary-foreground": colors.surface,
    "--destructive": destructive,
    "--destructive-foreground": onFill(parseHex(destructive)),

    // States, as washes over whatever fill they sit on.
    "--hover": layer(strengths.hover),
    "--hover-strong": layer(strengths.selection),
    "--selection": layer(strengths.selection),
    "--selection-hover": layer(0.2),
    "--selection-emphasis": layer(0.26),
    "--accent": layer(strengths.selected),
    "--accent-foreground": foreground,
    "--sidebar-accent": layer(strengths.hover),
    "--sidebar-accent-foreground": foreground,
    "--sidebar-selected": layer(strengths.selected),
    "--user-message": layer(strengths.hover),
    "--chat-code-surface": layer(strengths.hover),

    // Lines. Dividers are hairlines; a control's own boundary and the focus ring must clear 3:1.
    "--border": layer(strengths.hairline),
    "--border-light": layer(0.14),
    "--border-heavy": layer(0.26),
    // A control's edge sits on the page, on its own fill, in a menu, and on a hovered or selected
    // row (a switch track, a pressed segment, a ring inside a highlighted row): check every one.
    "--input": line(3.15, textFills),
    "--ring": line(3.3, textFills),
    // A thumb's edge is drawn over the thumb and read against the track under it, so it is not a
    // wash over the track: the alpha has to carry the contrast through the thumb's own fill.
    "--thumb": rgba(ink, lineOver(surface, ink, parseHex(track), 3.15)),

    // Semantics.
    "--success": success,
    "--success-foreground": onFill(parseHex(success)),
    "--warning": warning,
    // Kept for the components that name it: warning already reads on its own tint, so they agree.
    "--warning-text": warning,
    "--warning-foreground": onFill(parseHex(warning)),
    "--info": info,
    "--info-on-fill": onFill(parseHex(info)),
    "--link": info,
    "--skill": skill,
    "--status-success": success,
    "--status-failure": destructive,
    "--status-open": success,
    "--status-merged": info,
    "--status-neutral": textSecondary,

    // Semantic tints: one strength per variant, measured with the hue's own text on top. The edge
    // is the tint's border, a line in the hue rather than a control's boundary.
    "--destructive-tint": tint(destructive),
    "--destructive-edge": tintEdge(destructive),
    "--success-tint": tint(success),
    "--success-edge": tintEdge(success),
    "--warning-tint": tint(warning),
    "--warning-edge": tintEdge(warning),
    "--info-tint": tint(info),
    "--info-edge": tintEdge(info),

    // Brand.
    "--brand": colors.accent,
    "--brand-text": brandText,
    "--brand-fill": brandFill,

    // Chrome, one tone: the rail, the page and the composer are the same sheet.
    "--app-shell": colors.surface,
    "--app-content": colors.surface,
    "--sidebar": colors.surface,
    "--sidebar-foreground": foreground,
    "--sidebar-primary": foreground,
    "--sidebar-primary-foreground": colors.surface,
    "--composer-surface": colors.surface,

    // The ambient texture draws in the theme's own ink, so a preset tints its own background.
    // The dot field reads this token's alpha as its strength: ink washes out on a light surface,
    // so light needs twice the ink for the same presence.
    "--dot-ink": layer(light ? 1 : 0.5),
    "--dither-ink": layer(0.24),

    // Elevation.
    "--app-shadow-control": `0 1px 2px ${rgba(BLACK, light ? 0.08 : 0.24)}`,
    "--app-shadow-composer": light
      ? `0 4px 18px -6px ${rgba(ink, 0.07)}`
      : `0 6px 24px -10px ${rgba(BLACK, 0.3)}`,
    // One floating language: a popover and a dialog cast the same shadow, a dialog from higher up.
    "--app-shadow-popover": `0 12px 32px -8px ${rgba(BLACK, light ? 0.18 : 0.5)}`,
    "--app-shadow-dialog": `0 16px 50px -12px ${rgba(BLACK, light ? 0.34 : 0.7)}`,
    // The one backdrop behind every modal surface.
    "--scrim": rgba(BLACK, light ? 0.4 : 0.6),
  }
}

/** The semantic hues a theme reads in, and every fill they and body text are measured on. */
interface SemanticSet {
  /** The solid fills and the hover and selected washes over them (`bodyFills`). */
  textFills: Rgb[]
  /** Each semantic tint over the page, a raised card and a menu. */
  tintFills: Rgb[]
  destructive: string
  success: string
  skill: string
  warning: string
  info: string
}

/**
 * The semantic hues for one ink, each kept where it reads and moved toward a clear extreme where
 * it does not. A hue reads on every text fill, and on its own tint wherever that tint is laid: the
 * page, a raised card and a floating menu.
 */
function semanticSet(colors: ChromeTheme, ink: Rgb, variant: ThemeVariant): SemanticSet {
  const surface = parseHex(colors.surface)
  const strengths = WASH[variant]
  const share = Math.min(1, strengths.surface * washScale(colors.contrast))
  const popoverShare = Math.min(1, strengths.popover * washScale(colors.contrast))
  const textFills = bodyFills(surface, ink, variant, colors.contrast)
  const tintBases = [
    surface,
    mix(surface, ink, share),
    variant === "light" ? surface : mix(surface, ink, popoverShare),
  ]
  const tintOver = (color: Rgb) => tintBases.map((base) => mix(base, color, TINT[variant]))
  const semantic = (value: string) =>
    formatHex(
      readableWhere(parseHex(value), surface, (candidate) => [
        ...textFills,
        ...tintOver(candidate),
      ]),
    )
  const hues = {
    destructive: semantic(colors.semanticColors.diffRemoved),
    success: semantic(colors.semanticColors.diffAdded),
    skill: semantic(colors.semanticColors.skill),
    warning: semantic(FIXED_HUES[variant].warning),
    info: semantic(FIXED_HUES[variant].info),
  }
  const tintFills = [hues.destructive, hues.success, hues.warning, hues.info].flatMap((hue) =>
    tintOver(parseHex(hue)),
  )

  return { textFills, tintFills, ...hues }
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

/** The WCAG contrast ratio between two colours. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const first = luminance(a)
  const second = luminance(b)

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/** The WCAG contrast ratio between two `#rrggbb` colours. */
export function hexContrast(a: string, b: string): number {
  return contrastRatio(parseHex(a), parseHex(b))
}

/**
 * The ink a theme's colours read with: `ink` itself when it clears `minimum` on every fill body
 * text lands on, otherwise moved toward the clearer extreme. Text on the page is the one pair a
 * person edits by hand, so it is held to the floor the derivation promises instead of being
 * written through at 1:1.
 */
export function readableInk(colors: ChromeTheme, variant: ThemeVariant, minimum = 4.55): string {
  const surface = parseHex(colors.surface)
  const ink = parseHex(colors.ink)
  const clears = (candidate: Rgb) =>
    bodyFills(surface, candidate, variant, colors.contrast).every(
      (fill) => contrastRatio(candidate, fill) >= minimum,
    )

  if (clears(ink)) return colors.ink

  const target = contrastRatio(BLACK, surface) >= contrastRatio(WHITE, surface) ? BLACK : WHITE
  let low = 0
  let high = 1

  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2

    if (clears(mix(ink, target, middle))) high = middle
    else low = middle
  }

  return formatHex(mix(ink, target, high))
}

/**
 * Every fill a body-size label can land on: the page and the solid fills raised from it, then the
 * hover and selected washes laid over the page, a card and a menu (a hovered row, a highlighted
 * menu item, the active rail row).
 */
function bodyFills(surface: Rgb, ink: Rgb, variant: ThemeVariant, contrast: number): Rgb[] {
  const strengths = WASH[variant]
  const scale = washScale(contrast)
  const over = (base: Rgb, alpha: number) => mix(base, ink, Math.min(1, alpha * scale))
  const raised = over(surface, strengths.surface)
  const popover = variant === "light" ? surface : over(surface, strengths.popover)
  const washes = [strengths.hover, strengths.selected].flatMap((alpha) =>
    [surface, raised, popover].map((base) => over(base, alpha)),
  )

  return [surface, raised, over(surface, strengths.muted), popover, ...washes]
}

/** Choose ink by the fill, not by the page behind it. */
function onFill(fill: Rgb): string {
  return contrastRatio(fill, BLACK) >= contrastRatio(fill, WHITE) ? "#000000" : "#ffffff"
}

/**
 * A secondary text colour: the ink mixed into the surface at `alpha`, lifted toward the ink until
 * every fill in `fills` carries it at `minimum`. Never an alpha, so the value is the one rendered.
 */
function readableWash(
  surface: Rgb,
  ink: Rgb,
  alpha: number,
  minimum: number,
  fills: Rgb[],
): string {
  const clears = (step: number) =>
    fills.every((fill) => contrastRatio(mix(surface, ink, step), fill) >= minimum)

  if (clears(alpha)) return formatHex(mix(surface, ink, alpha))

  let low = alpha
  let high = 1

  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2

    if (clears(middle)) high = middle
    else low = middle
  }

  return formatHex(mix(surface, ink, high))
}

/** The lightest share of the ink over `surface` that still clears `minimum`. */
function lineAlpha(surface: Rgb, ink: Rgb, minimum: number): number {
  if (contrastRatio(ink, surface) < minimum) return 1

  let low = 0
  let high = 1

  for (let step = 0; step < 20; step++) {
    const middle = (low + high) / 2

    if (contrastRatio(mix(surface, ink, middle), surface) >= minimum) high = middle
    else low = middle
  }

  return high
}

/** The lightest share of the ink that, drawn over `own`, clears `minimum` against `reference`. */
function lineOver(own: Rgb, ink: Rgb, reference: Rgb, minimum: number): number {
  let low = 0
  let high = 1

  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2

    if (contrastRatio(mix(own, ink, middle), reference) >= minimum) high = middle
    else low = middle
  }

  return high
}

/** Keep the hue where it reads on every fill; otherwise move it toward the clearer extreme. */
function readableAgainst(color: Rgb, fills: Rgb[], minimum: number): Rgb {
  // An empty list passes every check, so the colour itself stands in for the missing fill.
  return readableWhere(color, fills[0] ?? color, () => fills, minimum)
}

/**
 * Keep the hue where it reads on every fill `fillsFor` names for it, otherwise move it toward the
 * extreme clearer on `surface`. The fills can depend on the candidate, so a hue is measured on its
 * own tint as that tint moves with it.
 */
function readableWhere(
  color: Rgb,
  surface: Rgb,
  fillsFor: (candidate: Rgb) => Rgb[],
  minimum = 4.55,
): Rgb {
  const clears = (candidate: Rgb) =>
    fillsFor(candidate).every((fill) => contrastRatio(candidate, fill) >= minimum)

  if (clears(color)) return color

  const target = contrastRatio(BLACK, surface) >= contrastRatio(WHITE, surface) ? BLACK : WHITE
  let low = 0
  let high = 1

  for (let step = 0; step < 24; step++) {
    const middle = (low + high) / 2

    if (clears(mix(color, target, middle))) high = middle
    else low = middle
  }

  return mix(color, target, high)
}

/** One colour channel as two hex digits. */
function hexPart(value: number): string {
  return value.toString(16).padStart(2, "0")
}

function formatHex(color: Rgb): string {
  return `#${hexPart(color.red)}${hexPart(color.green)}${hexPart(color.blue)}`
}

function rgba(color: Rgb, alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha))

  return `rgb(${color.red} ${color.green} ${color.blue} / ${Number(clamped.toFixed(3))})`
}
