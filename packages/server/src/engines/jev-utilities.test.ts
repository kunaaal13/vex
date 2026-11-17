import { expect, test } from "bun:test"

import type { BotLook } from "@vex/core/protocol/bot-avatars"

import { JevUtilities, type JevUtilityPorts } from "./jev-utilities"

function fixture(overrides: Partial<JevUtilityPorts> = {}) {
  const calls: string[] = []
  const logs: string[] = []
  const taken: BotLook[] = []
  const ports: JevUtilityPorts = {
    platformKey: "platform-key",
    greetingEnabled: true,
    openUserKey: async () => {
      calls.push("key")

      return "user-key"
    },
    claimAllowance: async (utility) => {
      calls.push(`claim:${utility}`)

      return true
    },
    classifyGreeting: async (key, text) => {
      calls.push(`greeting:${key}:${text}`)

      return { focus: "writing", gentle: false }
    },
    chooseOrb: async (key, name, role, _log, budgetMs) => {
      calls.push(`orb:${key}:${name}:${role}:${budgetMs}`)

      return { family: "shaping", finish: "gold", variant: "bloom", tint: "slate" }
    },
    usedAvatars: () => {
      calls.push("taken")

      return taken
    },
    log: (line) => logs.push(line),
    ...overrides,
  }

  return { utility: new JevUtilities(ports), calls, logs, taken }
}

test("a funded greeting claims its allowance before dispatch without opening BYOK", async () => {
  const { utility, calls } = fixture()

  expect(await utility.classifyGreeting("Draft a note")).toEqual({
    focus: "writing",
    gentle: false,
  })
  expect(calls).toEqual(["claim:greeting", "greeting:platform-key:Draft a note"])
})

test("avatar previews cap the model budget and read occupied identities after dispatch", async () => {
  const { utility, calls } = fixture()
  const preview = await utility.previewAvatar({ name: "Ada", role: "Design", budgetMs: 20000 })

  expect(preview.source).toBe("platform")
  expect(preview.avatar).toMatchObject({ preset: "shaping-8", finish: "stock", sculpture: "bloom" })
  expect(calls).toEqual(["claim:avatar", "orb:platform-key:Ada:Design:8000", "taken"])
})

test("a disabled greeting does not resolve funding or spend allowance", async () => {
  const { utility, calls } = fixture({ greetingEnabled: false, platformKey: null })

  expect(await utility.classifyGreeting("Draft")).toBeNull()
  expect(calls).toEqual([])
})

test("missing funding does not consume allowance and gives a stable avatar fallback", async () => {
  const { utility, calls } = fixture({ platformKey: null, openUserKey: async () => null })

  expect(await utility.classifyGreeting("Draft")).toBeNull()

  const first = await utility.previewAvatar({ name: "Ada", role: "Design" })
  const second = await utility.previewAvatar({ name: "Ada", role: "Design" })

  expect(first.source).toBe("missing-key")
  expect(second).toEqual(first)
  expect(calls).toEqual(["taken", "taken"])
})

test("blank platform funding falls back to BYOK and honors a shorter avatar deadline", async () => {
  const { utility, calls } = fixture({ platformKey: "  " })

  expect((await utility.previewAvatar({ name: "Ada", role: "Design", budgetMs: 700 })).source).toBe(
    "byok",
  )
  expect(calls).toEqual(["key", "claim:avatar", "orb:user-key:Ada:Design:700", "taken"])
})

test("denied allowances never dispatch models and keep the existing avatar diagnostic", async () => {
  const { utility, calls, logs } = fixture({ claimAllowance: async () => false })

  expect(await utility.classifyGreeting("Draft")).toBeNull()
  expect((await utility.previewAvatar({ name: "Ada", role: "Design" })).source).toBe("unavailable")
  expect(calls).toEqual(["taken"])
  expect(logs).toEqual(["[jev] avatar burst allowance exhausted"])
})

test("no-fit remains distinct from unavailable and uses a stable avatar", async () => {
  const { utility } = fixture({ chooseOrb: async () => null })
  const first = await utility.previewAvatar({ name: "Ada", role: "Design" })

  expect(first.source).toBe("no-fit")
  expect(await utility.previewAvatar({ name: "Ada", role: "Design" })).toEqual(first)
})

test("caught failures keep diagnostics without logging exception messages or credentials", async () => {
  const failure = Object.assign(new Error("secret-key raw provider body"), {
    code: "validation",
    status: 422,
    detail: "invalid answers at [family.choice] secret-key",
  })
  const { utility, logs } = fixture({
    classifyGreeting: async () => {
      throw failure
    },
    chooseOrb: async () => {
      throw failure
    },
  })

  expect(await utility.classifyGreeting("Draft")).toBeNull()
  expect((await utility.previewAvatar({ name: "Ada", role: "Design" })).source).toBe("unavailable")
  expect(logs).toEqual([
    "[jev] greeting context unavailable code=validation status=422 paths=family.choice",
    "[jev] orb selection failed code=validation status=422 paths=family.choice; using a stable fallback",
  ])
})

test("credential and budget failures use the same safe workflow fallbacks", async () => {
  for (const overrides of [
    {
      platformKey: null,
      openUserKey: async () => {
        throw new Error("sealed secret")
      },
    },
    {
      claimAllowance: async () => {
        throw new Error("storage detail")
      },
    },
  ]) {
    const { utility, calls, logs } = fixture(overrides)

    expect(await utility.classifyGreeting("Draft")).toBeNull()
    expect((await utility.previewAvatar({ name: "Ada", role: "Design" })).source).toBe(
      "unavailable",
    )
    expect(calls).toEqual(["taken"])
    expect(logs).toEqual([
      "[jev] greeting context unavailable code=unknown",
      "[jev] orb selection failed code=unknown; using a stable fallback",
    ])
  }
})

test("model diagnostics keep their existing prefix", async () => {
  const { utility, logs } = fixture({
    classifyGreeting: async (_key, _text, log) => {
      log("questions=focus,sensitive")

      return { focus: "writing", gentle: true }
    },
  })

  expect(await utility.classifyGreeting("Draft")).toEqual({ focus: "writing", gentle: true })
  expect(logs).toEqual(["[jev] questions=focus,sensitive"])
})

test("an avatar allocated while Jev is running is excluded from the preview", async () => {
  const occupied: BotLook[] = []
  const { utility } = fixture({
    chooseOrb: async () => {
      await Promise.resolve()
      occupied.push({
        kind: "orb",
        preset: "shaping-8",
        finish: "stock",
        detail: 3,
        sculpture: "bloom",
        tint: "slate",
      })

      return { family: "shaping", finish: "gold", variant: "bloom", tint: "slate" }
    },
    usedAvatars: () => occupied,
  })
  const preview = await utility.previewAvatar({ name: "Ada", role: "Design" })

  expect(preview.source).toBe("platform")
  expect(preview.avatar).not.toHaveProperty("sculpture")
})

test("an empty avatar request is rejected before funding", () => {
  const { utility, calls } = fixture()

  expect(utility.previewAvatar({ name: "", role: "" })).rejects.toThrow(
    "Enter a name or description",
  )
  expect(calls).toEqual([])
})
