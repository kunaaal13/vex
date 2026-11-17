import { expect, test } from "bun:test"

import {
  AvatarSource,
  BotLook,
  NO_ORBS_MESSAGE,
  ORB_TINTS,
  OrbLook,
  OrbSculpture,
  OrbVariant,
  OrbTint,
  orbIsTaken,
  orbOfLook,
  parseBotLook,
  pickOrb,
  pickTemplateOrb,
  sameLook,
  type OrbFamily,
  type OrbFinish,
  type OrbTint as OrbTintType,
} from "@vex/core/protocol/bot-avatars"

/** Identity key used by the uniqueness assertions: preset + detail only (tint is cosmetic). */
function key(orb: { preset: string; detail?: number | undefined }): string {
  return `${orb.preset}:${orb.detail ?? 0}`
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

test("200 sequential pickOrb calls with a growing taken list produce no duplicates", () => {
  const taken: OrbLook[] = []
  const keys = new Set<string>()

  for (let i = 0; i < 200; i++) {
    const orb = pickOrb(`bot-${i}`, "member", taken)

    keys.add(key(orb))
    taken.push(orb)
  }

  expect(taken).toHaveLength(200)
  expect(keys.size).toBe(200)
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

test("two orbs with the same preset and detail are taken even when their tints differ", () => {
  const azure: OrbLook = { kind: "orb", preset: "working-1", finish: "stock", tint: "azure" }
  const jade: OrbLook = { kind: "orb", preset: "working-1", finish: "stock", tint: "jade" }

  expect(orbIsTaken(azure, [jade])).toBe(true)
  expect(orbIsTaken(jade, [azure])).toBe(true)
})

test("an explicit colour tint is kept when that identity is free", () => {
  const orb = pickOrb("Ada", "member", [], "working", "stock", "balanced", "jade")

  expect(tintOf(orb)).toBe("jade")
})

test("pickOrb throws once all 256 preset+detail identities are taken", () => {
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

  expect(taken).toHaveLength(256)
  expect(() => pickOrb("Late", "member", taken)).toThrow(NO_ORBS_MESSAGE)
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

test("pickTemplateOrb reallocations never reuse a preset+detail slot", () => {
  const preferred: OrbLook = { kind: "orb", preset: "working-3", finish: "silver" }
  const taken: BotLook[] = [preferred]
  const seen = new Set<string>([key(preferred)])

  for (let i = 0; i < 255; i++) {
    const orb = pickTemplateOrb(`plain-${i}`, "member", taken, preferred)
    const identity = key(orb)

    expect(OrbLook.safeParse(orb).success).toBe(true)
    expect(seen.has(identity)).toBe(false)
    seen.add(identity)
    taken.push(orb)
  }

  expect(seen.size).toBe(256)
})

for (const sculpture of OrbSculpture.options) {
  test(`${sculpture} selects its fixed fallback and survives stored round trips`, () => {
    const orb = pickOrb("Ada", "member", [], "working", "gold", sculpture, "rose")
    const preset = sculpture === "bloom" ? "shaping-8" : "solving-8"

    expect(orb).toEqual({
      kind: "orb",
      preset,
      finish: "stock",
      tint: "slate",
      detail: 3,
      sculpture,
    })
    expect(parseBotLook(JSON.stringify(orb))).toEqual(orb)
    expect(pickTemplateOrb("Ada", "member", [], orb)).toEqual(orb)
    const legacy = { kind: "orb", preset, finish: "stock", tint: "slate", detail: 3 } as const

    expect(sameLook(orb, legacy)).toBe(false)
    expect(orbIsTaken(orb, [legacy])).toBe(true)
    expect(orbIsTaken(legacy, [orb])).toBe(true)

    for (const taken of [orb, legacy]) {
      const fallback = pickOrb("Ada", "member", [taken], "working", "gold", sculpture)
      const template = pickTemplateOrb("Ada", "member", [taken], orb)

      expect(key(fallback)).not.toBe(key(orb))
      expect("sculpture" in fallback).toBe(false)
      expect(key(template)).not.toBe(key(orb))
      expect("sculpture" in template).toBe(false)
    }
  })
}

test("invalid sculpture combinations retain the classic saved look", () => {
  const classic = { kind: "orb", preset: "working-1", finish: "gold", detail: 2 } as const

  for (const sculpture of ["bloom", "signal", "unknown"]) {
    const parsed = parseBotLook(JSON.stringify({ ...classic, sculpture }))

    expect(parsed).toMatchObject(classic)
    expect("sculpture" in parsed && parsed.sculpture).toBeFalsy()
  }

  for (const detail of [undefined, 1, 2]) {
    const parsed = OrbLook.parse({ ...classic, preset: "shaping-8", detail, sculpture: "bloom" })

    expect("sculpture" in parsed).toBe(false)
  }

  expect(
    OrbLook.parse({ kind: "orb", preset: "vector", finish: "stock", sculpture: "bloom" }),
  ).toEqual({ kind: "orb", preset: "vector", finish: "stock" })
})

test("classic variant indexing stays fixed while hash choices include both sculptures", () => {
  const classic: OrbVariant[] = [
    "balanced",
    "bold",
    "dense",
    "delicate",
    "geometry1",
    "geometry2",
    "geometry3",
    "geometry4",
  ]

  expect(OrbVariant.options.slice(0, 8)).toEqual(classic)

  for (const [index, variant] of OrbVariant.options.slice(0, 8).entries()) {
    expect(pickOrb("Ada", "member", [], "working", "silver", variant).preset).toBe(
      `working-${index + 1}`,
    )
  }

  const sculptures = new Set<string>()

  for (let index = 0; index < 200; index++) {
    const orb = pickOrb(`bot-${index}`, "member", [])

    expect(pickOrb(`bot-${index}`, "member", [])).toEqual(orb)

    if ("sculpture" in orb && orb.sculpture) sculptures.add(orb.sculpture)
  }

  expect([...sculptures].toSorted()).toEqual(["bloom", "signal"])
})

test("repeated named selections exhaust exactly the classic 256 identity slots", () => {
  const taken: OrbLook[] = []
  const identities = new Set<string>()

  for (let index = 0; index < 256; index++) {
    const sculpture = index % 2 === 0 ? "bloom" : "signal"
    const orb = pickOrb("Ada", "member", taken, "working", "stock", sculpture)

    expect(OrbLook.parse(orb)).toEqual(orb)
    expect(identities.has(key(orb))).toBe(false)
    identities.add(key(orb))
    taken.push(orb)
  }

  for (const sculpture of OrbSculpture.options) {
    expect(() => pickOrb("Ada", "member", taken, "working", "stock", sculpture)).toThrow(
      NO_ORBS_MESSAGE,
    )
  }
})
