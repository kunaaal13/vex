import { expect, test } from "bun:test"

import {
  AvatarSource,
  BotLook,
  ORB_TINTS,
  OrbLook,
  OrbTint,
  orbIsTaken,
  orbOfLook,
  parseBotLook,
  pickOrb,
  pickTemplateOrb,
  sameLook,
  type OrbFamily,
  type OrbFinish,
  type OrbVariant,
  type OrbTint as OrbTintType,
} from "@vex/protocol/bot-avatars"

/** Identity key used by the uniqueness assertions below: preset + detail + tint. */
function key(orb: {
  preset: string
  detail?: number | undefined
  tint?: OrbTintType | undefined
}): string {
  const tint = orb.tint === "slate" ? "none" : orb.tint

  return `${orb.preset}:${orb.detail ?? 0}:${tint ?? "none"}`
}

/** Read a colour tint off an OrbLook union without inventing one. */
function tintOf(orb: OrbLook): OrbTintType | undefined {
  return "tint" in orb ? orb.tint : undefined
}

test("OrbTint, ORB_TINTS and AvatarSource describe the new axes", () => {
  expect(OrbTint.options).toEqual([
    "slate",
    "azure",
    "teal",
    "jade",
    "amber",
    "rose",
    "violet",
    "lime",
  ])
  expect(ORB_TINTS).toEqual(OrbTint.options)
  expect(AvatarSource.options).toEqual(["byok", "platform", "missing-key", "unavailable", "no-fit"])
})

test("a legacy face and an old orb still parse and keep no tint", () => {
  const legacyFace = {
    shape: "rectangle",
    color: "#2b49a3",
    trim: "#93a6c8",
    screen: "#e8f2ff",
    antenna: false,
  }
  const face = BotLook.parse(legacyFace)
  const faceOrb = orbOfLook(face)

  expect("kind" in faceOrb).toBe(true)
  expect("tint" in faceOrb).toBe(false)

  const oldOrb = { kind: "orb", preset: "working-1", finish: "stock" } as const
  const parsed = OrbLook.parse(oldOrb)
  const visible = orbOfLook(parsed)

  expect(parsed).toEqual(oldOrb)
  expect("tint" in parsed).toBe(false)
  expect(visible).toBe(parsed)
  expect("tint" in visible).toBe(false)
})

test("300 sequential pickOrb calls with a growing taken list produce no duplicates", () => {
  const taken: OrbLook[] = []
  const keys = new Set<string>()

  for (let i = 0; i < 300; i++) {
    const orb = pickOrb(`bot-${i}`, "member", taken)

    keys.add(key(orb))
    taken.push(orb)
  }

  expect(taken).toHaveLength(300)
  expect(keys.size).toBe(300)
})

test("pickOrb with allowTint false never emits a tint field", () => {
  for (let i = 0; i < 60; i++) {
    const orb = pickOrb(`plain-${i}`, "member", [], undefined, undefined, undefined, "jade", false)

    expect("tint" in orb).toBe(false)
    expect(OrbLook.safeParse(orb).success).toBe(true)
  }
})

test("300 sequential picks keep the legacy orbs unique by preset and detail", () => {
  const taken: OrbLook[] = []
  const legacyKeys = new Set<string>()
  let legacyCount = 0

  for (let i = 0; i < 300; i++) {
    // Only 256 preset+detail slots exist; past that, tinted picks reuse them safely.
    const allowTint = i >= 256
    const orb = pickOrb(
      `legacy-${i}`,
      "member",
      taken,
      undefined,
      undefined,
      undefined,
      undefined,
      allowTint,
    )

    taken.push(orb)

    if (!allowTint) {
      legacyCount++
      expect("tint" in orb).toBe(false)
      const detail = "detail" in orb ? (orb.detail ?? 0) : 0
      const legacyKey = `${orb.preset}:${detail}`

      expect(legacyKeys.has(legacyKey)).toBe(false)
      legacyKeys.add(legacyKey)
    }
  }

  expect(taken).toHaveLength(300)
  expect(legacyCount).toBe(256)
  expect(legacyKeys.size).toBe(256)
})

test("allowTint true keeps the tinted behaviour unchanged", () => {
  const omitted = pickOrb("Ada", "member", [], "working", "stock", "balanced", "slate")
  const explicit = pickOrb("Ada", "member", [], "working", "stock", "balanced", "slate", true)

  expect(explicit).toEqual(omitted)
  expect(tintOf(explicit)).toBe("slate")

  const jade = pickOrb("Ada", "member", [], "working", "stock", "balanced", "jade", true)

  expect(tintOf(jade)).toBe("jade")
  expect(OrbLook.safeParse(jade).success).toBe(true)
})

test("an invalid variant still yields a valid family preset", () => {
  const orb = pickOrb("Ada", "member", [], undefined, undefined, "bogus" as OrbVariant)

  expect(orb.preset).toMatch(
    /^(working|searching|solving|listening|connecting|weaving|breathing|shaping)-[1-8]$/,
  )
  expect(OrbLook.safeParse(orb).success).toBe(true)
})

test("invalid family, finish and tint still yield a valid orb", () => {
  const orb = pickOrb(
    "Ada",
    "member",
    [],
    "bogus" as OrbFamily,
    "bogus" as OrbFinish,
    undefined,
    "bogus" as OrbTintType,
  )

  expect(OrbLook.safeParse(orb).success).toBe(true)
  expect(orb.preset).toMatch(
    /^(working|searching|solving|listening|connecting|weaving|breathing|shaping)-[1-8]$/,
  )
})

test("parseBotLook keeps an orb with an unknown tint by degrading to neutral", () => {
  const stored = JSON.stringify({
    kind: "orb",
    preset: "weaving-4",
    finish: "silver",
    detail: 2,
    tint: "chartreuse",
  })

  const look = parseBotLook(stored)

  expect("kind" in look).toBe(true)
  expect(look).toMatchObject({ preset: "weaving-4", finish: "silver", detail: 2 })
  expect("tint" in look && look.tint).toBe("slate")
})

test("with no tint argument, pickOrb still yields a colour tint sometimes", () => {
  const tints = new Set<OrbTintType>()

  for (let i = 0; i < 120; i++) {
    const tint = tintOf(pickOrb(`shade-${i}`, "member", []))

    if (tint !== undefined) tints.add(tint)
  }

  expect(tints.size).toBeGreaterThan(1)
})

test("slate is stored explicitly so a new neutral orb is not mistaken for a legacy orb", () => {
  expect(tintOf(pickOrb("Ada", "member", [], "working", "stock", "balanced", "slate"))).toBe(
    "slate",
  )

  const derived: OrbLook[] = []

  for (let i = 0; i < 200; i++) derived.push(pickOrb(`neutral-${i}`, "member", []))

  expect(derived.every((orb) => "tint" in orb)).toBe(true)
  expect(derived.some((orb) => "tint" in orb && orb.tint === "slate")).toBe(true)
})

test("an old no-tint orb and a new slate orb at the same preset/detail are taken by each other", () => {
  const oldOrb: OrbLook = { kind: "orb", preset: "working-1", finish: "stock" }
  const slateOrb: OrbLook = {
    kind: "orb",
    preset: "working-1",
    finish: "stock",
    tint: "slate",
  }

  expect(orbIsTaken(oldOrb, [slateOrb])).toBe(true)
  expect(orbIsTaken(slateOrb, [oldOrb])).toBe(true)
  expect(sameLook(oldOrb, slateOrb)).toBe(false)
})

test("an explicit colour tint is kept when that identity is free", () => {
  const orb = pickOrb("Ada", "member", [], "working", "stock", "balanced", "jade")

  expect(tintOf(orb)).toBe("jade")
})

test("when the preferred tint is fully occupied, pickOrb still returns an unused identity", () => {
  const taken: OrbLook[] = []

  for (const family of [
    "working",
    "searching",
    "solving",
    "listening",
    "connecting",
    "weaving",
    "breathing",
    "shaping",
  ] as OrbFamily[]) {
    for (let presetNumber = 1; presetNumber <= 8; presetNumber++) {
      for (let detail = 0; detail < 4; detail++) {
        const preset = `${family}-${presetNumber}`

        taken.push(
          detail === 0
            ? { kind: "orb", preset, finish: "stock", tint: "amber" }
            : { kind: "orb", preset, finish: "stock", detail, tint: "amber" },
        )
      }
    }
  }

  const orb = pickOrb("Late", "member", taken, undefined, undefined, undefined, "amber")

  expect(taken.some((item) => key(item) === key(orb))).toBe(false)
  expect(orbIsTaken(orb, taken)).toBe(false)
})

test("sameLook treats two orbs differing only by colour tint as different", () => {
  const azure: OrbLook = { kind: "orb", preset: "working-1", finish: "stock", tint: "azure" }
  const jade: OrbLook = { kind: "orb", preset: "working-1", finish: "stock", tint: "jade" }

  expect(sameLook(azure, jade)).toBe(false)
  expect(sameLook({ ...azure }, { ...azure })).toBe(true)
})

test("pickTemplateOrb preserves the preferred orb's tint when it is free", () => {
  const preferred: OrbLook = {
    kind: "orb",
    preset: "working-3",
    finish: "silver",
    detail: 2,
    tint: "rose",
  }

  expect(pickTemplateOrb("Ada", "member", [], preferred)).toEqual(preferred)
})

test("pickTemplateOrb passes the preferred tint through when falling back", () => {
  const preferred: OrbLook = {
    kind: "orb",
    preset: "working-3",
    finish: "silver",
    tint: "violet",
  }

  const orb = pickTemplateOrb("Ada", "member", [preferred], preferred)

  expect(tintOf(orb)).toBe("violet")
  expect(key(orb)).not.toBe(key(preferred))
})

test("pickTemplateOrb with allowTint false reallocates an untinted orb with unique preset/detail", () => {
  // A tinted preferred orb that is already claimed still forces a reallocation.
  const tinted: OrbLook = {
    kind: "orb",
    preset: "working-3",
    finish: "silver",
    detail: 2,
    tint: "rose",
  }
  const first = pickTemplateOrb("Ada", "member", [tinted], tinted, false)

  expect("tint" in first).toBe(false)
  expect(OrbLook.safeParse(first).success).toBe(true)
  expect(orbIsTaken(first, [tinted])).toBe(false)

  // Repeated legacy reallocations never reuse a preset+detail slot.
  const preferred: OrbLook = { kind: "orb", preset: "working-3", finish: "silver" }
  const taken: BotLook[] = [preferred]
  const seen = new Set<string>([`${preferred.preset}:0`])

  for (let i = 0; i < 255; i++) {
    const orb = pickTemplateOrb(`plain-${i}`, "member", taken, preferred, false)
    const detail = "detail" in orb ? (orb.detail ?? 0) : 0
    const legacyKey = `${orb.preset}:${detail}`

    expect("tint" in orb).toBe(false)
    expect(OrbLook.safeParse(orb).success).toBe(true)
    expect(seen.has(legacyKey)).toBe(false)
    seen.add(legacyKey)
    taken.push(orb)
  }

  expect(seen.size).toBe(256)
})
