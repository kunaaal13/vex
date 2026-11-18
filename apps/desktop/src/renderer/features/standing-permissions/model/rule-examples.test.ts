import { describe, expect, test } from "bun:test"

import type { PermissionEffect } from "@vex/core/protocol/permissions"
import { bindStandingRule } from "@vex/core/rules/bind"

import { RULE_EXAMPLES, RULE_MULTI_TARGET_EXAMPLE } from "./rule-examples"

describe("the standing-rule examples", () => {
  test("every example is a rule the gate binds for the effect it is shown under", () => {
    for (const [effect, example] of Object.entries(RULE_EXAMPLES) as [PermissionEffect, string][]) {
      const binding = bindStandingRule(example, { effect })

      expect(`${effect} ${example} ${binding.ok}`).toBe(`${effect} ${example} true`)
    }
  })

  test("the example for a rule naming several targets binds every address it names", () => {
    const bound = bindStandingRule(RULE_MULTI_TARGET_EXAMPLE, { effect: "deny" })

    expect(bound.ok && bound.targetGlobs).toEqual([
      "alice@example.com",
      "bob@example.com",
      "carol@example.com",
    ])
  })

  test("the phrasings that used to be taught are still refused", () => {
    // The empty state recommended these, so a first rule written from the screen failed and the
    // toast blamed the rule it had just suggested. They are the reason the copy names an action.
    for (const phrase of ["Send routine emails for me", "you can always send emails"]) {
      expect(bindStandingRule(phrase, { effect: "allow" }).ok).toBe(false)
    }
  })

  test("a deny example reads on its own, without the effect picker", () => {
    expect(bindStandingRule(RULE_EXAMPLES.deny, { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlobs: [],
      category: "destructive_or_irreversible",
    })
  })
})
