// The design rules from docs/interface.md that a class string can break, checked over every
// renderer source file. oxlint has no rule that reads Tailwind classes, so this test is the
// guardrail: a banned class fails here with the token to use instead.

import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

/** One banned pattern and what to write instead. */
interface DesignRule {
  name: string
  pattern: RegExp
  instead: string
}

/** Tailwind's palette hues: colour comes from the theme's tokens, never the palette. */
const HUES =
  "gray|zinc|neutral|slate|stone|red|green|emerald|blue|amber|yellow|orange|purple|pink|rose|sky|indigo|violet|teal|cyan|lime|fuchsia"

/** A class token's start: not inside a longer word or an arbitrary value. */
const START = String.raw`(?<![\w-])`

const RULES = [
  {
    name: "palette",
    pattern: new RegExp(
      `${START}(?:text|bg|border|stroke|fill|ring|outline|decoration|divide|from|via|to|shadow|accent|caret)-(?:${HUES})-\\d{2,3}\\b`,
      "u",
    ),
    instead: "a theme token: text-success, bg-warning-tint, border-info-edge, StatusDot tones",
  },
  {
    name: "arbitrary-text-size",
    pattern: new RegExp(String.raw`${START}text-\[\d+(?:\.\d+)?(?:px|rem|em)\]`, "u"),
    instead: "a step of the type scale (text-4xs … text-4xl) in app/styles/index.css",
  },
  {
    name: "smallest-text",
    pattern: new RegExp(String.raw`${START}text-3xs\b`, "u"),
    instead: "text-2xs; 10px is below the smallest step body text may use",
  },
  {
    name: "arbitrary-radius",
    pattern: new RegExp(String.raw`${START}rounded(?:-[a-z]{1,2})?-\[(?!inherit\])`, "u"),
    instead: "a radius step (rounded-xs … rounded-4xl)",
  },
  {
    name: "alpha-text",
    pattern: new RegExp(String.raw`${START}text-[a-z][\w-]*/(?:\d+|\[)`, "u"),
    instead: "text-muted-foreground or the hue's own text token, never an alpha on ink",
  },
  {
    name: "alpha-semantic",
    pattern: new RegExp(
      String.raw`${START}[a-z]+-(?:destructive|success|warning|info)(?:-[a-z]+)?/(?:\d+|\[)`,
      "u",
    ),
    instead: "the tint and edge tokens: bg-*-tint, border-*-edge",
  },
  {
    name: "black-scrim",
    pattern: new RegExp(String.raw`${START}bg-black/`, "u"),
    instead: "bg-scrim (or scrimClassName from @/shared/ui/overlay)",
  },
  {
    name: "ad-hoc-ring",
    pattern: /focus-visible:ring-/u,
    instead: "focus-visible:focus-ring (or focus-ring-inset, focus-ring-field)",
  },
  {
    name: "outline-without-ring",
    // Matched per class string below: outline-none is fine beside a focus-ring utility.
    pattern: new RegExp(String.raw`${START}(?:[\w[\]&=:-]+:)?outline-none\b`, "u"),
    instead: "a focus-ring utility in the same class string, or an allowlisted reason",
  },
] as const satisfies readonly DesignRule[]

type RuleName = (typeof RULES)[number]["name"]

/** A rule by its name. */
const RULE = new Map<RuleName, DesignRule>(RULES.map((rule) => [rule.name, rule]))

/** A justified exception: every match of `rule` in `file` passes, for `reason`. */
interface Exception {
  file: string
  rule: RuleName
  reason: string
}

const ALLOWED: Exception[] = [
  {
    file: "pages/chat/ui/agent-screen.tsx",
    rule: "black-scrim",
    reason: "The bot's screen mock is always dark, like the device it draws, in either theme.",
  },
  {
    file: "pages/chat/ui/agent-screen.tsx",
    rule: "alpha-text",
    reason: "White ink on the always-dark screen mock; theme tokens would flip with the theme.",
  },
  {
    file: "shared/ui/image-viewer.tsx",
    rule: "black-scrim",
    reason: "Controls float over the photo itself, so they stay white on black in either theme.",
  },
  {
    file: "shared/ui/image-viewer.tsx",
    rule: "alpha-text",
    reason: "White ink over the photo, as above.",
  },
  {
    file: "shared/ui/button.tsx",
    rule: "alpha-semantic",
    reason: "Hover on the solid destructive fill (/90), not a tint.",
  },
  {
    file: "shared/ui/badge.tsx",
    rule: "alpha-semantic",
    reason: "Hover on the solid destructive fill (/90), not a tint.",
  },
  {
    file: "app/layout/quit-confirmation.tsx",
    rule: "alpha-semantic",
    reason: "A key chip on the solid destructive button: ink at 20% over the fill.",
  },
  {
    file: "features/role-draft/ui/role-field.tsx",
    rule: "outline-without-ring",
    reason: "The bordered shell draws the ring with has-[textarea:focus-visible]:focus-ring-field.",
  },
  {
    file: "features/find-in-chat/ui/find-in-chat.tsx",
    rule: "outline-without-ring",
    reason: "The search shell draws the ring with has-[input:focus-visible]:focus-ring-field.",
  },
  {
    file: "entities/timeline/ui/question-card.tsx",
    rule: "outline-without-ring",
    reason: "The answer row draws the ring with has-[input:focus-visible]:focus-ring-inset.",
  },
  {
    file: "shared/ui/prompt-editor.tsx",
    rule: "outline-without-ring",
    reason: "The composer box draws the ring around the editor (focus-ring-field).",
  },
  {
    file: "shared/ui/dialog.tsx",
    rule: "outline-without-ring",
    reason: "The popup takes focus only programmatically on open; its controls carry the ring.",
  },
  {
    file: "shared/ui/sheet.tsx",
    rule: "outline-without-ring",
    reason: "The popup takes focus only programmatically on open; its controls carry the ring.",
  },
  {
    file: "shared/ui/dropdown-menu.tsx",
    rule: "outline-without-ring",
    reason: "The menu surface holds focus while items highlight; each item shows the highlight.",
  },
  {
    file: "shared/ui/command.tsx",
    rule: "outline-without-ring",
    reason: "The list is driven from the input (aria-activedescendant); items show the highlight.",
  },
]

const ROOT = new URL("../..", import.meta.url).pathname

/** String and template literals: the class strings a rule reads. */
const LITERAL = /"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'/gu

/** Every renderer source file, tests and generated code aside. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) return sourceFiles(path)

    const source = /\.tsx?$/u.test(entry.name) && !entry.name.includes(".test.")

    return source && entry.name !== "routeTree.gen.ts" ? [relative(ROOT, path)] : []
  })
}

/** Text as spaces, keeping its line breaks. */
const blank = (text: string) => text.replaceAll(/[^\n]/gu, " ")

/** Blanks comments, keeping line numbers, so prose about a banned class never trips a rule. */
function withoutComments(source: string): string {
  return source
    .replaceAll(/\/\*[\s\S]*?\*\//gu, blank)
    .replaceAll(/(^|\s)\/\/[^\n]*/gu, (line, lead: string) => lead + blank(line.slice(lead.length)))
}

/** "file:line: class (rule)" for every banned class in one file. */
function violations(file: string): { rule: RuleName; at: string }[] {
  const source = withoutComments(readFileSync(join(ROOT, file), "utf8"))
  const found: { rule: RuleName; at: string }[] = []

  for (const literal of source.matchAll(LITERAL)) {
    const text = literal[0]
    const line = source.slice(0, literal.index).split("\n").length

    for (const { name, pattern } of RULES) {
      const match = pattern.exec(text)

      if (!match) continue

      if (name === "outline-without-ring" && text.includes("focus-ring")) continue

      found.push({ rule: name, at: `${file}:${line}: ${match[0]}` })
    }
  }

  return found
}

const FILES = sourceFiles(ROOT)
const FOUND = FILES.flatMap(violations)

/** Whether an exception covers this match. */
const allowed = (rule: RuleName, at: string) =>
  ALLOWED.some((entry) => entry.rule === rule && at.startsWith(`${entry.file}:`))

describe("design rules", () => {
  test("the scan reads the renderer's source", () => {
    expect(FILES.length).toBeGreaterThan(300)
  })

  test("no renderer class breaks a design rule", () => {
    const broken = FOUND.flatMap(({ rule, at }) =>
      allowed(rule, at) ? [] : [`${at} (${rule}: use ${RULE.get(rule)?.instead})`],
    )

    expect(broken).toEqual([])
  })

  test("every exception still matches something, so the allowlist cannot go stale", () => {
    const unused = ALLOWED.flatMap((entry) =>
      FOUND.some(({ rule, at }) => rule === entry.rule && at.startsWith(`${entry.file}:`))
        ? []
        : [`${entry.file} (${entry.rule})`],
    )

    expect(unused).toEqual([])
  })

  test("each rule catches the class it bans and passes the token", () => {
    const cases: [RuleName, string, string][] = [
      ["palette", "hover:bg-emerald-500", "bg-success-tint"],
      ["arbitrary-text-size", "text-[14px]/5", "text-sm"],
      ["smallest-text", "text-3xs", "text-2xs"],
      ["arbitrary-radius", "rounded-t-[11px]", "before:rounded-[inherit]"],
      ["alpha-text", "text-foreground/70", "text-muted-foreground"],
      ["alpha-semantic", "bg-destructive/10", "bg-destructive-tint"],
      ["black-scrim", "bg-black/40", "bg-scrim"],
      ["ad-hoc-ring", "focus-visible:ring-2", "focus-visible:focus-ring"],
      ["outline-without-ring", "focus-visible:outline-none", "outline-hidden"],
    ]

    for (const [rule, banned, fine] of cases) {
      const pattern = RULE.get(rule)?.pattern

      expect(`${banned} ${pattern?.test(banned)}`).toBe(`${banned} true`)
      expect(`${fine} ${pattern?.test(fine)}`).toBe(`${fine} false`)
    }
  })
})
