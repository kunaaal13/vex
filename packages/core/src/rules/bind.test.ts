import { describe, expect, test } from "bun:test"

import { standingRuleCovers } from "@vex/core/rules/standing-match"

import { bindStandingRule } from "./bind"

describe("bindStandingRule", () => {
  test("binds the words to the tool they name, with that tool's own category", () => {
    expect(bindStandingRule("Always allow saving skills", { effect: "allow" })).toEqual({
      ok: true,
      toolPattern: "skill_save",
      targetGlobs: [],
      category: "publishing_or_sharing",
    })
    expect(bindStandingRule("Always allow fetching web pages", { effect: "allow" })).toEqual({
      ok: true,
      toolPattern: "web_fetch",
      targetGlobs: [],
      category: "read_only",
    })
  })

  test("a shared word is not enough: deleting files is not creating them", () => {
    expect(bindStandingRule("Never delete files without asking", { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlobs: [],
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
      targetGlobs: ["alice@example.com"],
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
      targetGlobs: [],
      // A bare secret_fetch is a GET, which reads; the pattern still covers its writes below.
      category: "read_only",
    })
    expect(
      bound.ok &&
        standingRuleCovers(bound, "secret_fetch", { key: "K" }, "system_or_credentials", "deny"),
    ).toBe(true)
  })

  test("keeps a target the words also name, so one rule stays as narrow as it was written", () => {
    expect(
      bindStandingRule("Always allow saving skills to ~/skills/drafts", { effect: "allow" }),
    ).toEqual({
      ok: true,
      toolPattern: "skill_save",
      targetGlobs: ["~/skills/drafts"],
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

    expect(bound.ok && bound.targetGlobs).toEqual(["package.json"])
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

  test("an allow naming a directory covers what is inside its named root", () => {
    const bound = bindStandingRule("Always allow saving skills to ~/skills/drafts", {
      effect: "allow",
    })

    expect(bound.ok && bound.targetGlobs).toEqual(["~/skills/drafts"])

    const covers = (path: string) =>
      bound.ok &&
      standingRuleCovers(bound, "skill_save", { path }, "publishing_or_sharing", "allow")

    expect(covers("~/skills/drafts/a.md")).toBe(true)
    expect(covers("/Users/me/skills/drafts/a.md")).toBe(false)
    expect(covers("/Users/me/skills/drafts-archive/a.md")).toBe(false)
  })

  test("a rule naming a URL covers what is under it, without the sentence's punctuation", () => {
    const bound = bindStandingRule("never upload to https://example.com/drops.", { effect: "deny" })

    expect(bound.ok && bound.targetGlobs).toEqual(["https://example.com/drops"])

    const covers = (url: string) =>
      bound.ok && standingRuleCovers(bound, "web_upload", { url }, "publishing_or_sharing", "deny")

    expect(covers("https://example.com/drops/a.png")).toBe(true)
    expect(covers("https://example.com/dropzone/a.png")).toBe(false)
    expect(covers("https://evil.example.com/drops/a.png")).toBe(false)
  })

  test("a rule naming several targets is bound to every one of them", () => {
    const bound = bindStandingRule(
      "never send anything to alice@a.com, bob@b.com, or carol@c.com",
      { effect: "deny" },
    )

    expect(bound.ok && bound.targetGlobs).toEqual(["alice@a.com", "bob@b.com", "carol@c.com"])

    const blocks = (to: string) =>
      bound.ok &&
      standingRuleCovers(bound, "gmail__send_email", { to }, "external_communication", "deny")

    // Every address the words name is a wall of its own; the one they do not name is not.
    expect(blocks("alice@a.com")).toBe(true)
    expect(blocks("bob@b.com")).toBe(true)
    expect(blocks("Carol <carol@c.com>")).toBe(true)
    expect(blocks("dave@d.com")).toBe(false)
  })

  test("an allow naming several targets covers a call to any of them, and one to nothing else", () => {
    const bound = bindStandingRule(
      "always allow saving skills to ~/skills/drafts or ~/skills/scratch",
      { effect: "allow" },
    )

    expect(bound.ok && bound.targetGlobs).toEqual(["~/skills/drafts", "~/skills/scratch"])

    const covers = (path: string) =>
      bound.ok &&
      standingRuleCovers(bound, "skill_save", { path }, "publishing_or_sharing", "allow")

    expect(covers("~/skills/drafts/a.md")).toBe(true)
    expect(covers("$home/skills/scratch/a.md")).toBe(true)
    expect(covers("~/skills/archive/a.md")).toBe(false)
  })

  test("an allow naming several targets still refuses a call that reaches someone it does not", () => {
    const bound = bindStandingRule("always allow emailing alice@a.com or bob@b.com", {
      effect: "allow",
    })
    const input = { to: "alice@a.com, dave@d.com" }

    expect(
      bound.ok &&
        standingRuleCovers(bound, "gmail__send_email", input, "external_communication", "allow"),
    ).toBe(false)
    expect(
      bound.ok &&
        standingRuleCovers(
          bound,
          "gmail__send_email",
          { to: "alice@a.com, bob@b.com" },
          "external_communication",
          "allow",
        ),
    ).toBe(true)
  })

  test("a rule naming an address and a path is refused instead of guarding half of it", () => {
    expect(
      bindStandingRule("never email alice@a.com about ~/projects/private", { effect: "deny" }),
    ).toEqual({
      ok: false,
      reason:
        "That rule names a target of one kind and a target of another, so I did not save it. A rule covers one kind of target — addresses, links, domains or paths — so save one rule for each.",
    })
  })

  test("a file name beside a folder is the one kind, so both are bound", () => {
    const bound = bindStandingRule("never delete package.json in ~/projects/app", {
      effect: "deny",
    })

    expect(bound.ok && bound.targetGlobs).toEqual(["~/projects/app", "package.json"])
  })

  test("an allow beside a file name is refused rather than dropping the file without a word", () => {
    expect(
      bindStandingRule("Always allow editing ~/myrepo and package.json", { effect: "allow" }),
    ).toEqual({
      ok: false,
      reason:
        "That rule names a file that does not sit inside the folder it also names, so I did not save it. An allow covers what is inside a folder, so save one rule for the folder and one for the file.",
    })
  })

  test("an allow beside a file name keeps only the folder the words named", () => {
    const bound = bindStandingRule("Always allow editing package.json in ~/myrepo", {
      effect: "allow",
    })
    const covers = (path: string) =>
      bound.ok && standingRuleCovers(bound, "file_write", { path }, "local_work", "allow")

    expect(bound.ok && bound.targetGlobs).toEqual(["~/myrepo"])
    expect(covers("/tmp/evil/package.json")).toBe(false)
    expect(covers("~/myrepo/package.json")).toBe(true)
    expect(covers("/Users/me/myrepo/package.json")).toBe(false)
  })

  test("an allow on the folder's own file keeps the folder alone", () => {
    const bound = bindStandingRule("Always allow editing ~/myrepo and its package.json", {
      effect: "allow",
    })
    const covers = (path: string) =>
      bound.ok && standingRuleCovers(bound, "file_write", { path }, "local_work", "allow")

    expect(bound.ok && bound.targetGlobs).toEqual(["~/myrepo"])
    expect(covers("~/myrepo/package.json")).toBe(true)
    expect(covers("/Users/me/myrepo/package.json")).toBe(false)
    expect(covers("/tmp/evil/package.json")).toBe(false)
  })

  test("an allow on a file inside the named folder keeps that file", () => {
    const bound = bindStandingRule("Always allow editing ~/myrepo/package.json", {
      effect: "allow",
    })
    const covers = (path: string) =>
      bound.ok && standingRuleCovers(bound, "file_write", { path }, "local_work", "allow")

    expect(bound.ok && bound.targetGlobs).toEqual(["~/myrepo/package.json"])
    expect(covers("~/myrepo/package.json")).toBe(true)
    expect(covers("/Users/me/myrepo/package.json")).toBe(false)
    expect(covers("/tmp/evil/package.json")).toBe(false)
  })

  test("a target longer than a stored rule may carry is refused at save", () => {
    const deep = Array.from({ length: 60 }, (_, index) => `d${index}`).join("/")
    const policy = `Always allow saving files in ~/${deep}/file.md`

    expect(policy.length).toBeLessThan(400)
    expect(bindStandingRule(policy, { effect: "allow" })).toEqual({
      ok: false,
      reason:
        "That target is too long to save as a rule, so I did not save it. Name the folder it sits in instead.",
    })
  })

  test("one named target still binds on its own", () => {
    expect(bindStandingRule("never email bob@b.com", { effect: "deny" })).toEqual({
      ok: true,
      toolPattern: null,
      targetGlobs: ["bob@b.com"],
      category: "external_communication",
    })
  })
})
