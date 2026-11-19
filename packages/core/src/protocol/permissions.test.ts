import { describe, expect, test } from "bun:test"

import {
  compileStandingRule,
  globMatchesText,
  globToRegExp,
  inferActionCategory,
  standingRuleCovers,
} from "./permissions"

describe("inferActionCategory", () => {
  test("reads the category a rule is about from its own words", () => {
    expect(inferActionCategory("Never buy anything without asking")).toBe("financial_or_commitment")
    expect(inferActionCategory("never delete my notes")).toBe("destructive_or_irreversible")
    expect(inferActionCategory("Always send emails to my team")).toBe("external_communication")
    expect(inferActionCategory("you may publish to the blog")).toBe("publishing_or_sharing")
    expect(inferActionCategory("edit files in the project")).toBe("local_work")
    expect(inferActionCategory("use the browser freely")).toBe("browser_interaction")
    expect(inferActionCategory("run any terminal command")).toBe("system_or_credentials")
    expect(inferActionCategory("be nice")).toBe("general")
  })
})

describe("compileStandingRule", () => {
  test("keeps the address a rule names, lowered", () => {
    const compiled = compileStandingRule("Never email Alice@Example.com again")

    expect(compiled.category).toBe("external_communication")
    expect(compiled.targetGlob).toBe("alice@example.com")
  })

  test("reads a URL, a domain or a path, and drops the tilde so the glob matches both forms", () => {
    expect(compileStandingRule("never fetch https://evil.example.com/x").targetGlob).toBe(
      "https://evil.example.com/x",
    )
    expect(compileStandingRule("do not touch billing.example.com").targetGlob).toBe(
      "billing.example.com",
    )
    expect(compileStandingRule("never delete ~/Projects/keep").targetGlob).toBe("/projects/keep")
  })

  test("a bound Never covers exactly its category, and a legacy row matches nothing", () => {
    const compiled = compileStandingRule("Never delete files")

    expect(compiled.targetGlob).toBeNull()
    expect(
      standingRuleCovers(
        { ...compiled, bound: true },
        "delete_file",
        { path: "notes.md" },
        "destructive_or_irreversible",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        compiled,
        "delete_file",
        { path: "notes.md" },
        "destructive_or_irreversible",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(compiled, "read_file", { path: "notes.md" }, "read_only", "deny"),
    ).toBe(false)
    expect(
      standingRuleCovers(
        compiled,
        "delete_file",
        { path: "notes.md" },
        "destructive_or_irreversible",
        "allow",
      ),
    ).toBe(false)
  })
})

describe("standingRuleCovers", () => {
  const rule = compileStandingRule("never email alice@example.com")

  test("matches the named target anywhere in the arguments, ignoring case", () => {
    expect(
      standingRuleCovers(
        rule,
        "gmail__send_email",
        { to: "Alice@Example.com" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)
  })

  test("does not match a different target, a different category, or a matching tool name", () => {
    expect(
      standingRuleCovers(
        rule,
        "gmail__send_email",
        { to: "bob@example.com" },
        "external_communication",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(rule, "read_file", { path: "alice@example.com" }, "read_only", "deny"),
    ).toBe(false)
  })

  test("a rule bound to a tool ignores the category it was saved with, which arguments can change", () => {
    const scoped = { category: "read_only" as const, toolPattern: "secret_fetch", targetGlob: null }

    // secret_fetch classifies as read_only with empty arguments and as a credential write once it is
    // given one: the tool pattern is the binding, so the stale category must not veto the call.
    expect(
      standingRuleCovers(
        scoped,
        "secret_fetch",
        { key: "OPENAI_API_KEY" },
        "system_or_credentials",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        scoped,
        "secret_fetch",
        { key: "OPENAI_API_KEY" },
        "system_or_credentials",
        "allow",
      ),
    ).toBe(true)
    expect(standingRuleCovers(scoped, "file_read", { path: "a.md" }, "read_only", "deny")).toBe(
      false,
    )
  })

  test("a tool pattern must match the tool name it was written for", () => {
    const scoped = { ...rule, toolPattern: "gmail__*" }

    expect(
      standingRuleCovers(
        scoped,
        "gmail__send_email",
        { to: "alice@example.com" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        scoped,
        "slack__post",
        { to: "alice@example.com" },
        "external_communication",
        "deny",
      ),
    ).toBe(false)
  })

  test("a targeted allow covers every destination, a targeted deny fires on any", () => {
    const single = {
      category: "external_communication" as const,
      toolPattern: "gmail__send*",
      targetGlob: "alice@example.com",
    }
    const both = { to: "alice@example.com, bob@example.com" }

    expect(
      standingRuleCovers(single, "gmail__send_email", both, "external_communication", "allow"),
    ).toBe(false)
    expect(
      standingRuleCovers(single, "gmail__send_email", both, "external_communication", "deny"),
    ).toBe(true)
    expect(
      standingRuleCovers(
        single,
        "gmail__send_email",
        { to: "alice@example.com" },
        "external_communication",
        "allow",
      ),
    ).toBe(true)
  })

  test("general covers any category, a named one only its own", () => {
    const general = { ...rule, category: "general" as const }

    expect(
      standingRuleCovers(
        general,
        "gmail__send_email",
        { to: "alice@example.com" },
        "read_only",
        "deny",
      ),
    ).toBe(true)
  })
})

describe("globToRegExp", () => {
  test("anchors the whole string, with * and ? wildcards and no regex surprises", () => {
    expect(globToRegExp("gmail__*").test("gmail__send")).toBe(true)
    expect(globToRegExp("gmail__*").test("slack__gmail")).toBe(false)
    expect(globToRegExp("a.c").test("abc")).toBe(false)
    expect(globToRegExp("a?c").test("abc")).toBe(true)
    expect(globMatchesText("example.com", "MAIL TO Example.com now")).toBe(true)
  })
  test("a rule for one recipient, repo, URL or path never matches a different one", () => {
    const deny = (targetGlob: string, category: "external_communication" | "local_work") => ({
      category,
      toolPattern: null,
      targetGlob,
    })
    const email = { to: "mallory@example.com", body: "Tell alice@example.com the news" }

    // The body mentions the rule's target; the recipient is someone else.
    expect(
      standingRuleCovers(
        deny("alice@example.com", "external_communication"),
        "gmail__send",
        email,
        "external_communication",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(
        deny("alice@example.com", "external_communication"),
        "gmail__send",
        { to: "ALICE@example.com", body: "" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        deny("example.com", "external_communication"),
        "gmail__send",
        { to: "Alice <alice@example.com>" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)

    const repoTool = { repo: "acme/web", path: "src/index.ts" }

    expect(
      standingRuleCovers(
        deny("acme/web", "local_work"),
        "git_push",
        repoTool,
        "local_work",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        deny("acme/web", "local_work"),
        "git_push",
        { repo: "acme/web-admin" },
        "local_work",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(
        deny("src/index.ts", "local_work"),
        "file_write",
        { path: "src/index.ts" },
        "local_work",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        deny("src/index.ts", "local_work"),
        "file_write",
        { path: "src/index.tsx", note: "src/index.ts" },
        "local_work",
        "deny",
      ),
    ).toBe(false)
  })

  test("a rule about a domain sees the fields Composio's toolkits send to", () => {
    // Both spellings of the compiled target, so this reads the same on either side of the rename.
    const deny = {
      category: "external_communication" as const,
      toolPattern: null,
      targetGlob: "competitor.com",
      targetGlobs: ["competitor.com"],
    } as unknown as Parameters<typeof standingRuleCovers>[0]
    const covers = (input: Record<string, unknown>) =>
      standingRuleCovers(
        deny,
        "composio__gmail_send_email",
        input,
        "external_communication",
        "deny",
      )

    // Gmail's own spelling for a To recipient, and the rest of a To line.
    expect(covers({ recipient_email: "ceo@competitor.com", subject: "hi" })).toBe(true)
    expect(covers({ extra_recipients: ["lead@competitor.com"] })).toBe(true)
    // A body that mentions the domain is not a destination.
    expect(covers({ recipient_email: "friend@example.com", body: "about competitor.com" })).toBe(
      false,
    )
  })
})
