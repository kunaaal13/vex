import { afterEach, describe, expect, test } from "bun:test"

import { type LinkHealth, linkKeys, nextHealth, parseLinkUrl } from "@vex/core/chat/chat-links"
import { createThread, listThreads } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  chatLinkOf,
  linkHealth,
  linkWakesSince,
  recordLinkWake,
  saveChatLink,
  saveLinkHealth,
} from "./chat-link-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

describe("parseLinkUrl", () => {
  test("reads GitHub pull requests and issues, and Linear issues", () => {
    expect(parseLinkUrl("https://github.com/Acme/Widgets/pull/12/files?x=1")).toEqual({
      kind: "github_pr",
      ref: "Acme/Widgets#12",
      url: "https://github.com/Acme/Widgets/pull/12",
    })
    expect(parseLinkUrl(" https://github.com/acme/w.js/issues/007 ")?.ref).toBe("acme/w.js#7")
    expect(parseLinkUrl("https://linear.app/acme/issue/eng-42/fix-login")).toEqual({
      kind: "linear_issue",
      ref: "ENG-42",
      url: "https://linear.app/acme/issue/eng-42/fix-login",
    })
  })

  test("refuses anything else", () => {
    expect(parseLinkUrl("http://github.com/a/b/pull/1")).toBeNull()
    expect(parseLinkUrl("https://github.com.evil.com/a/b/pull/1")).toBeNull()
    expect(parseLinkUrl("https://github.com/a/b/commit/abc")).toBeNull()
    expect(parseLinkUrl("not a url")).toBeNull()
  })
})

test("linkKeys: a pull request is found by number and by head branch", () => {
  expect(linkKeys({ kind: "github_pr", ref: "Acme/Widgets#12", branch: "ada/Fast" })).toEqual([
    "github:acme/widgets#12",
    "github:acme/widgets@ada/Fast",
  ])
  expect(linkKeys({ kind: "linear_issue", ref: "ENG-1", branch: null })).toEqual(["linear:ENG-1"])
})

describe("nextHealth", () => {
  const base: LinkHealth = {
    state: "open",
    title: null,
    branch: null,
    ci: "failing",
    ciSha: "abc",
    review: null,
    fixAttempts: 2,
  }

  test("another check passing on a failed commit keeps it failing", () => {
    expect(nextHealth(base, { ci: { state: "passing", sha: "abc" } }).ci).toBe("failing")
  })

  test("a new commit starts over, and passing resets the fix count", () => {
    expect(nextHealth(base, { ci: { state: "pending", sha: "def" } })).toMatchObject({
      ci: "pending",
      ciSha: "def",
      fixAttempts: 2,
    })
    expect(nextHealth(base, { ci: { state: "passing", sha: "def" } }).fixAttempts).toBe(0)
  })
})

describe("chat link store", () => {
  test("a link shows on its chat and keeps its wakes", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)

    const threadId = createThread(storage, 1)
    const parsed = parseLinkUrl("https://github.com/Acme/Widgets/pull/12")

    if (!parsed) throw new Error("expected a link")

    saveChatLink(storage, threadId, { ...parsed, branch: "ada/fast", source: "branch" }, 10)
    saveChatLink(storage, threadId, { ...parsed, branch: null, source: "user" }, 20)

    const row = chatLinkOf(storage, threadId)

    expect(row?.branch).toBe("ada/fast")
    expect(row?.source).toBe("user")

    if (!row) throw new Error("expected a row")

    saveLinkHealth(storage, threadId, { ...linkHealth(row), ci: "failing", ciSha: "abc" }, 30)
    recordLinkWake(storage, threadId, { at: 40, sha: "abc", fix: true })

    expect(chatLinkOf(storage, threadId)).toMatchObject({ woke_sha: "abc", fix_attempts: 1 })
    expect(linkWakesSince(storage, threadId, 0)).toBe(1)
    expect(listThreads(storage)[0]?.link).toMatchObject({ ref: "Acme/Widgets#12", ci: "failing" })
  })
})
