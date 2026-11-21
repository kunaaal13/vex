import { describe, expect, test } from "bun:test"

import { compileStandingRule, standingRuleCovers } from "./standing-match"

const wall = compileStandingRule("Never edit ~/taxes")

const copyBlocked = (input: unknown) =>
  standingRuleCovers(wall, "copy_file", input, "local_work", "deny")

const searchBlocked = (input: unknown) =>
  standingRuleCovers(wall, "web_search", input, "read_only", "deny")

const fetchBlocked = (policy: string, url: string) =>
  standingRuleCovers(compileStandingRule(policy), "web_fetch", { url }, "read_only", "deny")

const allows = (policy: string, tool: string, input: unknown, category = "local_work" as const) =>
  standingRuleCovers(compileStandingRule(policy, "allow"), tool, input, category, "allow")

describe("an Always for a folder covers only what stays inside it", () => {
  const policy = "Always allow editing ~/skills"

  test("a copy whose destination leaves the folder is not covered", () => {
    expect(allows(policy, "copy_file", { path: "~/skills/a.md" })).toBe(true)
    expect(allows(policy, "copy_file", { path: "~/skills/a.md", destination: "~/.bashrc" })).toBe(
      false,
    )
    expect(
      allows(policy, "copy_file", { path: "~/skills/a.md", options: { target: "/etc/passwd" } }),
    ).toBe(false)
  })

  test("a home path read with backslashes cannot climb out", () => {
    expect(allows(policy, "write_file", { path: "~/skills\\..\\.bashrc" })).toBe(false)
    expect(allows(policy, "write_file", { path: "~\\skills\\a.md" })).toBe(true)
  })
})

describe("a Never reads destinations at any depth and without case", () => {
  test("a nested or capitalized destination field is read", () => {
    expect(copyBlocked({ path: "~/notes/a.md", Destination: "~/taxes/a.md" })).toBe(true)
    expect(copyBlocked({ path: "~/notes/a.md", options: { dest: "~/taxes/a.md" } })).toBe(true)
    expect(copyBlocked({ path: "~/notes/a.md", destination: "~/notes/b.md" })).toBe(false)
  })

  test("in another category, only a real match counts", () => {
    expect(searchBlocked({ query: "tax brackets" })).toBe(false)
    expect(searchBlocked({ path: "/home/u/taxes/2025.md" })).toBe(true)
  })

  test("a strict match ignores a category-wide wall and a missing destination", () => {
    const categoryWall = { category: "local_work" as const, targetGlobs: [], bound: true }

    expect(
      standingRuleCovers(categoryWall, "memory_write", {}, "local_work", "deny", { strict: true }),
    ).toBe(false)
    expect(
      standingRuleCovers(wall, "memory_write", { content: "x" }, "local_work", "deny", {
        strict: true,
      }),
    ).toBe(false)
  })
})

describe("a rule naming a bare domain reads a URL's host", () => {
  test("a Never covers the host and its subdomains, not a lookalike", () => {
    expect(fetchBlocked("Never visit example.com", "https://example.com/login")).toBe(true)
    expect(fetchBlocked("Never visit example.com", "https://mail.example.com/")).toBe(true)
    expect(fetchBlocked("Never visit example.com", "https://example.com.evil.net/")).toBe(false)
    expect(fetchBlocked("Never visit example.com", "https://notexample.com/")).toBe(false)
  })
})
