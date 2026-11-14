import { isString } from "@kriyabot/shared/guards"
import { z } from "zod"

/** The four head outlines a bot can have (robot-heads' shapes). */
export const BotHeadShape = z.enum(["rectangle", "square", "circle", "hexagon"])

export type BotHeadShape = z.infer<typeof BotHeadShape>

/** A `#rrggbb` colour. */
export const HexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a #rrggbb colour")

/** A bot's face: its head shape, shell, trim (ears and antenna collar) and LED colours, and whether its antenna shows. */
export const BotLook = z.object({
  shape: BotHeadShape,
  color: HexColor,
  trim: HexColor,
  screen: HexColor,
  antenna: z.boolean(),
})

export type BotLook = z.infer<typeof BotLook>

/** A named colour swatch in the face editor. */
export interface ColorSwatch {
  name: string
  hex: string
}

/** Shell colours the face editor offers before a custom one. */
export const SHELL_COLORS = [
  { name: "Cobalt", hex: "#2b49a3" },
  { name: "Tomato", hex: "#c8372d" },
  { name: "Tangerine", hex: "#e2762a" },
  { name: "Mustard", hex: "#e0ad1f" },
  { name: "Mint", hex: "#2f8f58" },
  { name: "Teal", hex: "#1f8189" },
  { name: "Grape", hex: "#6a45b8" },
  { name: "Bubblegum", hex: "#d9558f" },
  { name: "Graphite", hex: "#3a3d44" },
  { name: "Porcelain", hex: "#e6e6ea" },
] as const satisfies readonly ColorSwatch[]

/** Trim colours (ears and the antenna's collar). */
export const TRIM_COLORS = [
  { name: "Steel", hex: "#93a6c8" },
  { name: "Silver", hex: "#c4c9d2" },
  { name: "Brass", hex: "#c9a45c" },
  { name: "Copper", hex: "#c27a52" },
  { name: "Black", hex: "#2a2c31" },
] as const satisfies readonly ColorSwatch[]

/** LED colours on the screen. */
export const SCREEN_COLORS = [
  { name: "White", hex: "#e8f2ff" },
  { name: "Ice", hex: "#7fe7ff" },
  { name: "Matrix", hex: "#7dff9a" },
  { name: "Amber", hex: "#ffc46b" },
  { name: "Neon", hex: "#ff8fd0" },
] as const satisfies readonly ColorSwatch[]

/** One preset look: a head and a shell colour. */
interface PresetLook {
  head: BotHeadShape
  color: string
}

/**
 * The preset looks: templates, Karta and new bots start from one. Bots saved before custom faces
 * stored one of these names, and still read as it.
 */
export const BOT_AVATAR_LOOKS = {
  "blue-rectangle": { head: "rectangle", color: "#2b49a3" },
  "coral-circle": { head: "circle", color: "#e0563f" },
  "green-hexagon": { head: "hexagon", color: "#2f8f5b" },
  "violet-square": { head: "square", color: "#6b46c1" },
  "amber-rectangle": { head: "rectangle", color: "#d98a1c" },
  "teal-circle": { head: "circle", color: "#1f8a99" },
  "pink-hexagon": { head: "hexagon", color: "#d6457f" },
  "graphite-square": { head: "square", color: "#3d4452" },
  "red-rectangle": { head: "rectangle", color: "#b8323a" },
  "indigo-circle": { head: "circle", color: "#3f3fb0" },
  "lime-hexagon": { head: "hexagon", color: "#6e9a1f" },
  "sky-square": { head: "square", color: "#2f86d6" },
} as const satisfies Record<string, PresetLook>

export type BotAvatarKind = keyof typeof BOT_AVATAR_LOOKS

const isKind = (value: unknown): value is BotAvatarKind =>
  isString(value) && Object.hasOwn(BOT_AVATAR_LOOKS, value)

export const BOT_AVATAR_KINDS: readonly BotAvatarKind[] =
  Object.keys(BOT_AVATAR_LOOKS).filter(isKind)

export const BotAvatarKind = z.custom<BotAvatarKind>(isKind, "Unknown avatar")

/** A preset as a full look: steel trim, white LEDs and no antenna, as presets have always drawn. */
export function lookOf(kind: BotAvatarKind): BotLook {
  const preset = BOT_AVATAR_LOOKS[kind]

  return {
    shape: preset.head,
    color: preset.color,
    trim: TRIM_COLORS[0].hex,
    screen: SCREEN_COLORS[0].hex,
    antenna: false,
  }
}

/** A look, or a preset name read as its look (built-in templates name presets). */
export const BotFace = z.preprocess((value) => (isKind(value) ? lookOf(value) : value), BotLook)

/** Reads a stored face: a look saved as JSON, or a preset name from before custom faces. */
export function parseBotLook(stored: string): BotLook {
  if (isKind(stored)) return lookOf(stored)

  try {
    const look = BotLook.safeParse(JSON.parse(stored))

    if (look.success) return look.data
  } catch {
    // Not JSON: an unknown name falls through to the default face.
  }

  return lookOf("blue-rectangle")
}

/** Whether two looks would draw the same head. */
export function sameLook(a: BotLook, b: BotLook): boolean {
  return (
    a.shape === b.shape &&
    a.color.toLowerCase() === b.color.toLowerCase() &&
    a.trim.toLowerCase() === b.trim.toLowerCase() &&
    a.screen.toLowerCase() === b.screen.toLowerCase() &&
    a.antenna === b.antenna
  )
}

/** The first preset no bot wears yet; once all are taken, cycle through them. */
export function pickAvatar(taken: readonly BotLook[]): BotLook {
  const kind =
    BOT_AVATAR_KINDS.find((each) => !taken.some((look) => sameLook(look, lookOf(each)))) ??
    BOT_AVATAR_KINDS[taken.length % BOT_AVATAR_KINDS.length] ??
    "blue-rectangle"

  return lookOf(kind)
}
