import { describe, expect, test } from "bun:test"

import { standingRuleCovers } from "@vex/core/protocol/permissions"

import { bindStandingRule } from "./bind"

describe("bindStandingRule", () => {
  test("binds the words to the tool they name, with that tool's own category", () => {
    expect(bindStandingRule("Always allow saving skills", { effect: "allow" })).toEqual({
      ok: true,
      toolPattern: "skill_save",
      targetGlob: null,
      category: "publishing_or_sharing",
    })
    expect(bindStandingRule("Always allow fetching web pages", { effect: "allow" })).toEqual({
      ok: true,
      toolPattern: "web_fetch",
      targetGlob: null,
      category: "read_only",
    })
  })

  test("a shared word is not enough: deleting files is not creating them", () => {
    expect(bindStandingRule("Never delete files without asking", { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlob: null,
      category: "destructive_or_irreversible",
    })
    expect(bindStandingRule("Always allow deleting files", { effect: "allow" })).toEqual({
      ok: false,
      reason:
        'I could not tell which action this rule is about, so I did not save it. Name the action, like "always allow saving skills" or "never send email to alice@example.com". If it names a connector tool, check that the server is connected.',
    })
  })

  test("binds a named target, and refuses an Always that names neither a tool nor a target", () => {
    expect(bindStandingRule("Never email alice@example.com", { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlob: "alice@example.com",
      category: "external_communication",
    })
    expect(
      bindStandingRule("Always allow sending emails on my behalf", { effect: "allow" }).ok,
    ).toBe(false)
  })

  test("a rule bound to a tool is decided by the tool, whatever category the call lands in", () => {
    const bound = bindStandingRule("Never use secret_fetch", { effect: "deny" })

    expect(bound).toEqual({
      ok: true,
      toolPattern: "secret_fetch",
      targetGlob: null,
      category: "system_or_credentials",
    })
    expect(
      bound.ok && standingRuleCovers(bound, "secret_fetch", { key: "K" }, "read_only", "deny"),
    ).toBe(true)
  })

  test("keeps a target the words also name, so one rule stays as narrow as it was written", () => {
    expect(
      bindStandingRule("Always allow saving skills to ~/skills/drafts", { effect: "allow" }),
    ).toEqual({
      ok: true,
      toolPattern: "skill_save",
      targetGlob: "/skills/drafts",
      category: "publishing_or_sharing",
    })
  })

  test("takes the whole name, not a part of it, so nearby tools never share a rule", () => {
    expect(bindStandingRule("Always allow reading history", { effect: "allow" })).toEqual(
      expect.objectContaining({ ok: true, toolPattern: "history_read" }),
    )
    expect(bindStandingRule("Always allow reading my notes", { effect: "allow" }).ok).toBe(false)
  })
})
