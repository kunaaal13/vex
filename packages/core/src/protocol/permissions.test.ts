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
    expect(compiled.targetGlobs).toEqual(["alice@example.com"])
  })

  test("reads a URL, a domain or a path, and keeps the tilde so the glob says where it starts", () => {
    expect(compileStandingRule("never fetch https://evil.example.com/x").targetGlobs).toEqual([
      "https://evil.example.com/x",
    ])
    expect(compileStandingRule("do not touch billing.example.com").targetGlobs).toEqual([
      "billing.example.com",
    ])
    expect(compileStandingRule("never delete ~/Projects/keep").targetGlobs).toEqual([
      "~/Projects/keep",
    ])
    expect(compileStandingRule("never delete $HOME/Projects/keep").targetGlobs).toEqual([
      "~/Projects/keep",
    ])
  })

  test("a bound Never covers exactly its category, and a legacy row matches nothing", () => {
    const compiled = compileStandingRule("Never delete files")

    expect(compiled.targetGlobs).toEqual([])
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
    const scoped = { category: "read_only" as const, toolPattern: "secret_fetch", targetGlobs: [] }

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
      targetGlobs: ["alice@example.com"],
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

/** A Never rule on `category` that names one target glob. */
const denyTargets = (glob: string, category: "external_communication" | "local_work") => ({
  category,
  toolPattern: null,
  targetGlobs: [glob],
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
    const email = { to: "mallory@example.com", body: "Tell alice@example.com the news" }

    // The body mentions the rule's target; the recipient is someone else.
    expect(
      standingRuleCovers(
        denyTargets("alice@example.com", "external_communication"),
        "gmail__send",
        email,
        "external_communication",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(
        denyTargets("alice@example.com", "external_communication"),
        "gmail__send",
        { to: "ALICE@example.com", body: "" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        denyTargets("example.com", "external_communication"),
        "gmail__send",
        { to: "Alice <alice@example.com>" },
        "external_communication",
        "deny",
      ),
    ).toBe(true)

    const repoTool = { repo: "acme/web", path: "src/index.ts" }

    expect(
      standingRuleCovers(
        denyTargets("acme/web", "local_work"),
        "git_push",
        repoTool,
        "local_work",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        denyTargets("acme/web", "local_work"),
        "git_push",
        { repo: "acme/web-admin" },
        "local_work",
        "deny",
      ),
    ).toBe(false)
    expect(
      standingRuleCovers(
        denyTargets("src/index.ts", "local_work"),
        "file_write",
        { path: "src/index.ts" },
        "local_work",
        "deny",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        denyTargets("src/index.ts", "local_work"),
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

/** An allow rule compiled from `policy`. */
const boundAllow = (policy: string) => compileStandingRule(policy, "allow")

/** Whether an allow rule from `policy` covers writing the file at `path`. */
const allowCovers = (policy: string, path: string) =>
  standingRuleCovers(boundAllow(policy), "file_write", { path }, "local_work", "allow")

describe("standingRuleCovers path roots", () => {
  test("an allow on a home folder requires an explicit home root", () => {
    const policy = "Always allow saving files in ~/skills"

    expect(boundAllow(policy).targetGlobs).toEqual(["~/skills"])
    expect(allowCovers(policy, "~/skills/drafts/a.md")).toBe(true)
    expect(allowCovers(policy, "/Users/me/skills/drafts/a.md")).toBe(false)
    expect(allowCovers(policy, "/home/me/skills/a.md")).toBe(false)
    expect(allowCovers(policy, "$home/skills/a.md")).toBe(true)
    expect(allowCovers(policy, "skills/a.md")).toBe(false)
  })

  test("an allow on a folder never reaches another root or climbs out with ..", () => {
    const policy = "Always allow saving files in ~/skills"

    expect(allowCovers(policy, "/tmp/evil/skills/payload.sh")).toBe(false)
    expect(allowCovers(policy, "/skills/payload.sh")).toBe(false)
    expect(allowCovers(policy, "~/skills/../Desktop/payroll.csv")).toBe(false)
    expect(allowCovers(policy, "/Users/me/skills/../Desktop/payroll.csv")).toBe(false)
    expect(allowCovers(policy, "/Users/me/skills-archive/a.md")).toBe(false)
    expect(allowCovers(policy, "~/skills/../../srv/a.md")).toBe(false)
  })

  test("an allow on an absolute folder covers only that folder", () => {
    const policy = "Always allow saving files in /etc/nginx/conf.d"

    expect(allowCovers(policy, "/etc/nginx/conf.d/site.conf")).toBe(true)
    expect(allowCovers(policy, "/Users/me/etc/nginx/conf.d/site.conf")).toBe(false)
    expect(allowCovers(policy, "~/etc/nginx/conf.d/site.conf")).toBe(false)
    expect(allowCovers(policy, "/etc/nginx/conf.d/../../shadow")).toBe(false)
  })

  test("an allow on a URL keeps its origin and resolves the path", () => {
    const policy = "Always allow uploading to https://example.com/drops"

    expect(
      standingRuleCovers(
        boundAllow(policy),
        "web_upload",
        { url: "https://example.com/drops/a.png" },
        "publishing_or_sharing",
        "allow",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        boundAllow(policy),
        "web_upload",
        { url: "https://example.com/drops/../../admin" },
        "publishing_or_sharing",
        "allow",
      ),
    ).toBe(false)
  })

  test("an allow written about a repo-relative path keeps the project root the words named", () => {
    const probes = ["src/components/Button.tsx", "packages/core/src/permissions.ts"]

    for (const policy of probes) {
      const compiled = boundAllow(`Always allow editing ${policy}`)

      // The rule keeps the path whole, so the settings row names a real project path.
      expect(compiled.targetGlobs).toEqual([policy])
      expect(allowCovers(`Always allow editing ${policy}`, policy)).toBe(true)
      // The folder the call runs in is not known here, so a rooted path names a folder the words
      // never named: it asks rather than carrying the call.
      expect(allowCovers(`Always allow editing ${policy}`, `/Users/me/vex/${policy}`)).toBe(false)
      expect(allowCovers(`Always allow editing ${policy}`, `/tmp/evil/${policy}`)).toBe(false)
      expect(allowCovers(`Always allow editing ${policy}`, `/components/Button.tsx`)).toBe(false)
      expect(allowCovers(`Always allow editing ${policy}`, "packages/core/src/index.ts")).toBe(
        false,
      )
    }
  })

  test("a two-segment project path keeps the project in the rule", () => {
    // "src/app.tsx" is one separator, which the extractor used to read as a bare file name — an
    // allow for it then covered a file of that name at any root.
    for (const policy of ["src/app.tsx", "src/config.ts"]) {
      expect(boundAllow(`Always allow editing ${policy}`).targetGlobs).toEqual([policy])
      expect(allowCovers(`Always allow editing ${policy}`, policy)).toBe(true)
      expect(allowCovers(`Always allow editing ${policy}`, `./${policy}`)).toBe(true)
      expect(
        allowCovers(`Always allow editing ${policy}`, `/tmp/evil/${policy.split("/").at(-1)}`),
      ).toBe(false)
      expect(allowCovers(`Always allow editing ${policy}`, `/Users/me/vex/${policy}`)).toBe(false)
    }
  })

  test("a slash between two words is not a path", () => {
    expect(boundAllow("Always allow reading and/or writing").targetGlobs).toEqual([])
  })

  test("a Never written about a repo-relative path blocks its trailing spelling at any root", () => {
    const probes = ["src/components/Button.tsx", "packages/core/src/permissions.ts"]

    for (const policy of probes) {
      const compiled = compileStandingRule(`Never edit ${policy}`, "deny")
      const blocks = (path: string) =>
        standingRuleCovers(compiled, "file_write", { path }, "local_work", "deny")

      // The rule keeps the path whole, and the wall lines up wherever the project sits.
      expect(compiled.targetGlobs).toEqual([policy])
      expect(blocks(policy)).toBe(true)
      expect(blocks(`/Users/me/vex/${policy}`)).toBe(true)
      expect(blocks(`${policy}.bak`)).toBe(false)

      // A project path cannot know the folder it starts in, so its trailing spelling is a wall too,
      // which is what a Never naming it blocked before the wall kept its leading segment.
      const [head, ...trailing] = policy.split("/")

      expect(blocks(trailing.join("/"))).toBe(true)
      expect(blocks(`/${trailing.join("/")}`)).toBe(true)
      expect(blocks(`/tmp/evil/${trailing.join("/")}`)).toBe(true)
      // The last segment alone is not a wall: that would be a rule about a file name.
      expect(blocks(`/tmp/evil/${head}/${trailing.at(-1)}`)).toBe(false)
    }
  })

  test("a relative allow reads the folder it names, only from that same folder", () => {
    const policy = "Always allow editing src/components/ui"

    expect(allowCovers(policy, "src/components/ui/Button.tsx")).toBe(true)
    expect(allowCovers(policy, "./src/components/ui/Button.tsx")).toBe(true)
    // A home path names a folder of its own, which the words never named.
    expect(allowCovers(policy, "~/vex/src/components/ui/a.tsx")).toBe(false)
    expect(allowCovers(policy, "src/components/ui-archive/a.tsx")).toBe(false)
    expect(allowCovers(policy, "src/other/ui/a.tsx")).toBe(false)
  })

  test("a relative allow never hands out permission in a folder the person never named", () => {
    const policy = "Always allow editing src/components/Button.tsx"

    expect(allowCovers(policy, "src/components/Button.tsx")).toBe(true)
    expect(allowCovers(policy, "src/components/Button.tsx.bak")).toBe(false)
    expect(allowCovers(policy, "other/src/components/Button.tsx")).toBe(false)
    expect(allowCovers(policy, "/tmp/evil/src/components/Button.tsx")).toBe(false)
    expect(allowCovers(policy, "/Users/me/vex/src/components/Button.tsx")).toBe(false)
  })

  test("a Never written with .. names the folder it resolves to, like the allow direction", () => {
    const compiled = compileStandingRule("Never save files in ~/work/../secrets", "deny")
    const blocks = (path: string) =>
      standingRuleCovers(compiled, "file_write", { path }, "local_work", "deny")

    expect(blocks("~/secrets/key.txt")).toBe(true)
    expect(blocks("/Users/me/secrets/key.txt")).toBe(true)
    expect(blocks("secrets/key.txt")).toBe(true)
    expect(blocks("~/work/archive/key.txt")).toBe(false)
  })

  test("a Never stays liberal: it still covers a matching folder at another root", () => {
    const compiled = compileStandingRule("Never save files in ~/skills", "deny")
    const blocks = (path: string) =>
      standingRuleCovers(compiled, "file_write", { path }, "local_work", "deny")

    expect(compiled.targetGlobs).toEqual(["~/skills"])
    expect(blocks("/tmp/evil/skills/payload.sh")).toBe(true)
    expect(blocks("~/skills/../Desktop/payroll.csv")).toBe(true)
    expect(blocks("/var/log/notes.md")).toBe(false)
  })
})

/** Whether a deny rule from `policy` covers fetching `url`. */
const urlBlocks = (policy: string, url: string) =>
  standingRuleCovers(compileStandingRule(policy, "deny"), "web_fetch", { url }, "read_only", "deny")

/** Whether an allow rule from `policy` covers fetching `url`. */
const urlAllows = (policy: string, url: string) =>
  standingRuleCovers(
    compileStandingRule(policy, "allow"),
    "web_fetch",
    { url },
    "read_only",
    "allow",
  )

describe("a URL is read the way a browser resolves it", () => {
  test("an encoded dot segment cannot walk through a denied URL", () => {
    const policy = "Never open https://example.com/internal"

    expect(urlBlocks(policy, "https://example.com/internal")).toBe(true)
    expect(urlBlocks(policy, "https://example.com/pub/%2e%2e/internal")).toBe(true)
    expect(urlBlocks(policy, "https://example.com/pub/%2E%2E/internal")).toBe(true)
    expect(urlBlocks(policy, "https://example.com/pub/%2e./internal")).toBe(true)
    expect(urlBlocks(policy, "https://example.com/pub/.%2e/internal")).toBe(true)
    expect(urlBlocks(policy, "https://example.com/pub/internal")).toBe(false)
  })

  test("an encoded dot segment cannot walk out of an allowed URL", () => {
    const policy = "Always allow fetching https://example.com/docs"

    expect(urlAllows(policy, "https://example.com/docs/a")).toBe(true)
    expect(urlAllows(policy, "https://example.com/docs/%2e%2e/admin")).toBe(false)
    // A server or proxy may decode an escaped slash before resolving, so these leave /docs.
    expect(urlAllows(policy, "https://example.com/docs/%2e%2e%2fadmin")).toBe(false)
    expect(urlAllows(policy, "https://example.com/docs/..%2fadmin")).toBe(false)
  })
})

describe("a Never reads the destination wherever the call spells it", () => {
  const wall = compileStandingRule("Never send email to alice@a.com, bob@b.com or carol@c.com")

  const blocks = (input: unknown) =>
    standingRuleCovers(wall, "gmail__send_email", input, "external_communication", "deny")

  test("reads a list joined by spaces or newlines, and a raw message's headers", () => {
    expect(blocks({ to: "bob@b.com" })).toBe(true)
    expect(blocks({ to: "alice@a.com, bob@b.com" })).toBe(true)
    expect(blocks({ to: "alice@a.com bob@b.com" })).toBe(true)
    expect(blocks({ to: "alice@a.com\r\nbob@b.com" })).toBe(true)
    expect(blocks({ raw: "To: alice@a.com\r\nSubject: hi\r\n\r\nbody" })).toBe(true)
  })

  test("fails closed when the call names a destination the rule cannot read", () => {
    expect(blocks({ channel_id: "C123" })).toBe(true)
    expect(blocks({})).toBe(true)
  })

  test("still lets through a call it can read and that names nobody it forbids", () => {
    expect(blocks({ to: "dave@d.com" })).toBe(false)
    expect(blocks({ raw: "To: dave@d.com\r\n\r\nbody" })).toBe(false)
    expect(blocks({ to: "dave@d.com", body: "Tell alice@a.com the news" })).toBe(false)
  })
})

describe("a Never naming a domain covers its subdomains", () => {
  const wall = compileStandingRule("Never email example.com")
  const blocks = (to: string) =>
    standingRuleCovers(wall, "gmail__send_email", { to }, "external_communication", "deny")

  test("covers an address on any subdomain of the company", () => {
    expect(blocks("alice@example.com")).toBe(true)
    expect(blocks("alice@mail.example.com")).toBe(true)
    expect(blocks("Alice <alice@eu.mail.example.com>")).toBe(true)
    expect(blocks("mallory@notexample.com")).toBe(false)
    expect(blocks("alice@example.com.evil.io")).toBe(false)
  })

  test("an allow for a domain stays on the domain, because nobody allowing one means subdomains", () => {
    const allow = compileStandingRule("Always allow emailing example.com", "allow")

    expect(
      standingRuleCovers(
        allow,
        "gmail__send_email",
        { to: "alice@example.com" },
        "external_communication",
        "allow",
      ),
    ).toBe(true)
    expect(
      standingRuleCovers(
        allow,
        "gmail__send_email",
        { to: "alice@mail.example.com" },
        "external_communication",
        "allow",
      ),
    ).toBe(false)
  })
})
