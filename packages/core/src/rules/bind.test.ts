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

  test("a rule naming a file covers that file at any path, and only that file", () => {
    const bound = bindStandingRule("Never delete package.json in the project", { effect: "deny" })

    expect(bound.ok && bound.targetGlob).toBe("package.json")
    expect(
      bound.ok &&
        standingRuleCovers(
          bound,
          "file_delete",
          { path: "/Users/me/app/package.json" },
          "destructive_or_irreversible",
          "deny",
        ),
    ).toBe(true)
    expect(
      bound.ok &&
        standingRuleCovers(
          bound,
          "file_delete",
          { path: "~/app/package.json" },
          "destructive_or_irreversible",
          "deny",
        ),
    ).toBe(true)
    expect(
      bound.ok &&
        standingRuleCovers(
          bound,
          "file_delete",
          { path: "/Users/me/app/package.json.bak" },
          "destructive_or_irreversible",
          "deny",
        ),
    ).toBe(false)
  })

  test("a rule naming a directory covers what is inside it, at any root and in either spelling", () => {
    const bound = bindStandingRule("Always allow saving skills to ~/skills/drafts", {
      effect: "allow",
    })

    expect(bound.ok && bound.targetGlob).toBe("/skills/drafts")

    const covers = (path: string) =>
      bound.ok &&
      standingRuleCovers(bound, "skill_save", { path }, "publishing_or_sharing", "allow")

    expect(covers("~/skills/drafts/a.md")).toBe(true)
    expect(covers("/Users/me/skills/drafts/a.md")).toBe(true)
    expect(covers("/Users/me/skills/drafts-archive/a.md")).toBe(false)
  })

  test("a rule naming a URL covers what is under it, without the sentence's punctuation", () => {
    const bound = bindStandingRule("never upload to https://example.com/drops.", { effect: "deny" })

    expect(bound.ok && bound.targetGlob).toBe("https://example.com/drops")

    const covers = (url: string) =>
      bound.ok && standingRuleCovers(bound, "web_upload", { url }, "publishing_or_sharing", "deny")

    expect(covers("https://example.com/drops/a.png")).toBe(true)
    expect(covers("https://example.com/dropzone/a.png")).toBe(false)
    expect(covers("https://evil.example.com/drops/a.png")).toBe(false)
  })

  test("a rule naming several targets is refused rather than silently protecting one", () => {
    expect(
      bindStandingRule("never send anything to alice@a.com, bob@b.com, or carol@c.com", {
        effect: "deny",
      }),
    ).toEqual({
      ok: false,
      reason:
        "That rule names more than one target, so I did not save it. A rule may name one target, so save one rule for each address, link or path.",
    })
    expect(bindStandingRule("never email bob@b.com", { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlob: "bob@b.com",
      category: "external_communication",
    })
  })
})
