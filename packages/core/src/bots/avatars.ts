import { isString } from "@vex/core/utils/guards"
import { z } from "zod"

/** The four head outlines a bot can have (robot-heads' shapes). */
export const BotHeadShape = z.enum(["rectangle", "square", "circle", "hexagon"])

export type BotHeadShape = z.infer<typeof BotHeadShape>

/** A `#rrggbb` colour. */
export const HexColor = z.string().regex(/^#[0-9a-f]{6}$/i, "Use a #rrggbb colour")

/**
 * The colour family of an orb. `slate` is the neutral default: an identity saved without a tint
 * keeps rendering exactly as it always did.
 */
export const OrbTint = z.enum(["slate", "azure", "teal", "jade", "amber", "rose", "violet", "lime"])
export type OrbTint = z.infer<typeof OrbTint>
export const ORB_TINTS = OrbTint.options

/** Where a bot's avatar came from. */
export const AvatarSource = z.enum(["byok", "platform", "missing-key", "unavailable", "no-fit"])
export type AvatarSource = z.infer<typeof AvatarSource>

/** A bot's face: its head shape, shell, trim (ears and antenna collar) and LED colours, and whether its antenna shows. */
const LegacyBotLook = z.object({
  shape: BotHeadShape,
  color: HexColor,
  trim: HexColor,
  screen: HexColor,
  antenna: z.boolean(),
})

/** Named particle sculptures carried by compatible classic fallback identities. */
export const OrbSculpture = z.enum(["bloom", "signal"])
export type OrbSculpture = z.infer<typeof OrbSculpture>

const SCULPTURE_PRESETS = {
  bloom: "shaping-8",
  signal: "solving-8",
} as const satisfies Record<OrbSculpture, string>

// Appending named designs must never expand the classic preset numbering.
const CLASSIC_VARIANT_COUNT = 8

/** A saved orb identity. Vector's reserved preset always has the stock finish. */
export const OrbLook = z.union([
  z.object({ kind: z.literal("orb"), preset: z.literal("vector"), finish: z.literal("stock") }),
  z
    .object({
      kind: z.literal("orb"),
      preset: z
        .string()
        .regex(
          /^(working|searching|solving|listening|connecting|weaving|breathing|shaping)-[1-8]$/,
        ),
      finish: z.enum(["stock", "silver", "gold"]),
      detail: z.int().min(1).max(3).optional().catch(undefined),
      tint: OrbTint.optional().catch("slate"),
      sculpture: OrbSculpture.optional().catch(undefined),
    })
    .transform((orb) => {
      if (orb.sculpture && (orb.preset !== SCULPTURE_PRESETS[orb.sculpture] || orb.detail !== 3)) {
        delete orb.sculpture
      }

      return orb
    }),
])

/** Reads old saved faces as well as orb identities. */
export const BotLook = z.union([OrbLook, LegacyBotLook])

export type BotLook = z.infer<typeof BotLook>
export type OrbLook = z.infer<typeof OrbLook>

/** The visible orb for both current and historical identities. Never invents a tint. */
export function orbOfLook(avatar: BotLook): OrbLook {
  if ("kind" in avatar) return avatar

  let hash = 0

  for (const char of `${avatar.shape}${avatar.color}${avatar.trim}${avatar.screen}`) {
    hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0
  }

  const family = OrbFamily.options[hash % OrbFamily.options.length] ?? "working"

  return { kind: "orb", preset: `${family}-${(hash % 4) + 1}`, finish: "stock" }
}

/** Vector's fixed upstream composing orb. */
export const VECTOR_ORB: OrbLook = { kind: "orb", preset: "vector", finish: "stock" }

/** The upstream orb families available to ordinary bots. */
export const OrbFamily = z.enum([
  "working",
  "searching",
  "solving",
  "listening",
  "connecting",
  "weaving",
  "breathing",
  "shaping",
])
export type OrbFamily = z.infer<typeof OrbFamily>

/** The three finishes available on the orb itself. */
export const OrbFinish = z.enum(["stock", "silver", "gold"])
export type OrbFinish = z.infer<typeof OrbFinish>

/** Particle and geometry variations within each family. */
export const OrbVariant = z.enum([
  "balanced",
  "bold",
  "dense",
  "delicate",
  "geometry1",
  "geometry2",
  "geometry3",
  "geometry4",
  "bloom",
  "signal",
])
export type OrbVariant = z.infer<typeof OrbVariant>

export const ORB_TAKEN_MESSAGE = "That avatar was just used. Please try again."
export const NO_ORBS_MESSAGE =
  "No unique avatars are available. Remove a bot before adding another."

/** Old saved orbs omit detail; their original appearance is detail zero. */
function detailOf(orb: OrbLook): number {
  return "detail" in orb ? (orb.detail ?? 0) : 0
}

/** A candidate orb under construction, before it is returned. */
type MutableOrb = {
  kind: "orb"
  preset: string
  finish: OrbFinish
  detail?: number
  tint?: OrbTint
}

/** Identity key: preset + detail only. Tint is cosmetic and never decides whether two orbs match. */
function identityOf(orb: OrbLook): string {
  return `${orb.preset}:${detailOf(orb)}`
}

/** Whether this pattern is in use, including a historical face and any finish. */
export function orbIsTaken(avatar: BotLook, taken: readonly BotLook[]): boolean {
  const key = identityOf(orbOfLook(avatar))

  return taken.some((look) => identityOf(orbOfLook(look)) === key)
}

/**
 * Select a stable variation and prefer one not already used by another bot.
 *
 * Identity space: 8 families x 8 presets x 4 detail slots = 256 identities. Tint is a cosmetic
 * colour for new clients and never takes part in uniqueness, so old clients see the same picks.
 */
export function pickOrb(
  name: string,
  role: string,
  taken: readonly BotLook[],
  family?: OrbFamily,
  finish?: OrbFinish,
  variant?: OrbVariant,
  tint?: OrbTint,
): OrbLook {
  let hash = 2166136261

  for (const char of `${name.toLowerCase()}\n${role.toLowerCase()}`) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
  }

  const hashFamily = OrbFamily.options[hash % OrbFamily.options.length] ?? "working"
  const hashFinish = OrbFinish.options[(hash >>> 5) % OrbFinish.options.length] ?? "stock"
  const chosenFamily = family
    ? OrbFamily.safeParse(family).success
      ? family
      : hashFamily
    : hashFamily
  const chosenFinish = finish
    ? OrbFinish.safeParse(finish).success
      ? finish
      : hashFinish
    : hashFinish
  const vi = variant ? OrbVariant.options.indexOf(variant) : -1
  const selectedVariant = OrbVariant.options[vi < 0 ? hash % OrbVariant.options.length : vi]
  const first = vi < 0 || vi >= CLASSIC_VARIANT_COUNT ? hash % CLASSIC_VARIANT_COUNT : vi
  // With no explicit tint, vary by hash so new clients still see colour variety; `slate` is neutral.
  const derivedTint = ORB_TINTS[(hash >>> 5) % ORB_TINTS.length] ?? "slate"
  const preferredTint = tint ? (OrbTint.safeParse(tint).success ? tint : derivedTint) : derivedTint

  const families = [chosenFamily, ...OrbFamily.options.filter((item) => item !== chosenFamily)]
  const occupied = new Set(taken.map((look) => identityOf(orbOfLook(look))))

  if (selectedVariant === "bloom" || selectedVariant === "signal") {
    const sculpture: OrbLook = {
      kind: "orb",
      preset: SCULPTURE_PRESETS[selectedVariant],
      detail: 3,
      finish: "stock",
      tint: "slate",
      sculpture: selectedVariant,
    }

    if (!occupied.has(identityOf(sculpture))) return sculpture
  }

  for (let detail = 0; detail < 4; detail++) {
    for (const item of families) {
      for (let index = 0; index < CLASSIC_VARIANT_COUNT; index++) {
        const preset = `${item}-${((first + index) % CLASSIC_VARIANT_COUNT) + 1}`
        const candidate: MutableOrb = {
          kind: "orb",
          preset,
          finish: chosenFinish,
          tint: preferredTint,
        }

        if (detail !== 0) candidate.detail = detail

        if (!occupied.has(identityOf(candidate))) {
          return candidate
        }
      }
    }
  }

  throw new Error(NO_ORBS_MESSAGE)
}

/** Prefer a template's visible identity while keeping the same allocation rules as Jev. */
export function pickTemplateOrb(
  name: string,
  role: string,
  taken: readonly BotLook[],
  preferred: BotLook,
): OrbLook {
  const orb = orbOfLook(preferred)

  if (orb.preset !== "vector" && !orbIsTaken(orb, taken)) return orb

  const [family, variant] = orb.preset.split("-")
  const parsedFamily = OrbFamily.safeParse(family)
  const index = Number(variant) - 1
  const preferredTint = "tint" in orb ? (orb.tint ?? "slate") : "slate"

  return pickOrb(
    name,
    role,
    taken,
    parsedFamily.success ? parsedFamily.data : undefined,
    orb.finish,
    OrbVariant.options[index],
    preferredTint,
  )
}

/** One preset look: a head and a shell colour. */
interface PresetLook {
  head: BotHeadShape
  color: string
}

/**
 * The preset looks: templates, Vector and new bots start from one. Bots saved before custom faces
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

export const BotAvatarKind = z.custom<BotAvatarKind>(isKind, "Unknown avatar")

/** A preset as a full look: steel trim, white LEDs and no antenna, as presets have always drawn. */
export function lookOf(kind: BotAvatarKind): z.infer<typeof LegacyBotLook> {
  const preset = BOT_AVATAR_LOOKS[kind]

  return {
    shape: preset.head,
    color: preset.color,
    trim: "#93a6c8",
    screen: "#e8f2ff",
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
  if ("kind" in a || "kind" in b) {
    return (
      "kind" in a &&
      "kind" in b &&
      a.preset === b.preset &&
      a.finish === b.finish &&
      detailOf(a) === detailOf(b) &&
      ("tint" in a ? a.tint : undefined) === ("tint" in b ? b.tint : undefined) &&
      ("sculpture" in a ? a.sculpture : undefined) === ("sculpture" in b ? b.sculpture : undefined)
    )
  }

  return (
    a.shape === b.shape &&
    a.color.toLowerCase() === b.color.toLowerCase() &&
    a.trim.toLowerCase() === b.trim.toLowerCase() &&
    a.screen.toLowerCase() === b.screen.toLowerCase() &&
    a.antenna === b.antenna
  )
}

/**
 * Old desktops draw the five-field face, not orbs. Map an orb onto a stable preset face so those
 * fields stay defined; a saved legacy face already has them and passes through.
 */
export function legacyAvatar(avatar: BotLook): z.infer<typeof LegacyBotLook> {
  if ("shape" in avatar) return avatar

  let hash = 0

  for (const char of avatar.preset) {
    hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0
  }

  const presets = Object.keys(BOT_AVATAR_LOOKS)
  const preset = BotAvatarKind.safeParse(presets[hash % presets.length])

  return lookOf(preset.success ? preset.data : "blue-rectangle")
}
