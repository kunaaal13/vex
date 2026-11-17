import { expect, test } from "bun:test"

import {
  branchPrefixFor,
  branchPrefixProblem,
  chatSlug,
  worktreeBranch,
  worktreePath,
  worktreeSlugOf,
} from "./worktree-names"

test("a chat's slug is the bot's name, its id and the chat's", () => {
  expect(chatSlug("Eng Supervisor", 3, 17)).toBe("eng-supervisor-3-17")
  expect(chatSlug("Café Bot!", 4, 1)).toBe("cafe-bot-4-1")
  expect(chatSlug("🤖", 5, 2)).toBe("bot-5-2")
})

test("the branch and folder come from the slug", () => {
  expect(worktreeBranch("vex/", "ada-1-2")).toBe("vex/ada-1-2")
  expect(worktreePath("/Users/ada/site/", "ada-1-2")).toBe("/Users/ada/site/.vex/worktrees/ada-1-2")
})

test("a worktree folder gives back its slug, any other path none", () => {
  expect(worktreeSlugOf("/Users/ada/site", "/Users/ada/site/.vex/worktrees/ada-1-2")).toBe(
    "ada-1-2",
  )
  expect(worktreeSlugOf("/Users/ada/site", "/Users/ada/site/.vex/worktrees/../x")).toBeNull()
  expect(worktreeSlugOf("/Users/ada/site", "/Users/ada/other/.vex/worktrees/a")).toBeNull()
})

test("a worktree made before the rename still resolves", () => {
  // The chat's binding holds this absolute path; it must keep working after the rename.
  expect(worktreeSlugOf("/Users/ada/site", "/Users/ada/site/.kriya/worktrees/ada-1-2")).toBe(
    "ada-1-2",
  )
})

test("branch prefixes follow git's rules", () => {
  expect(branchPrefixProblem("vex/")).toBeNull()
  // A project created before the rename keeps its stored prefix, so it must stay valid.
  expect(branchPrefixProblem("kriya/")).toBeNull()
  expect(branchPrefixProblem("")).toBeNull()
  expect(branchPrefixProblem("feat/bots-")).toBeNull()
  expect(branchPrefixProblem("/x")).not.toBeNull()
  expect(branchPrefixProblem("a..b")).not.toBeNull()
  expect(branchPrefixProblem("a b")).not.toBeNull()
  expect(branchPrefixProblem("a//b")).not.toBeNull()
  expect(branchPrefixProblem("-x")).not.toBeNull()
})

test("a new project's prefix is the user's first name", () => {
  expect(branchPrefixFor("Ada Lovelace")).toBe("ada/")
  expect(branchPrefixFor("  Zoë ")).toBe("zoe/")
  expect(branchPrefixFor("")).toBe("vex/")
  expect(branchPrefixFor(null)).toBe("vex/")
  expect(branchPrefixFor("!!!")).toBe("vex/")
})
