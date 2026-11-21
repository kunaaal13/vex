import { afterEach, describe, expect, test } from "bun:test"

import { type LinkHealth, linkKeys, nextHealth, parseLinkUrl } from "@vex/core/chat/chat-links"
import { createThread, listThreads } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  chatLinkIdentityMatches,
  chatLinkOf,
  deleteChatLink,
  linkHealth,
  linkWakesSince,
  recordLinkWake,
  saveChatLink,
  saveLinkHealth,
  setLinkAutoFix,
  syncChatLinkIndex,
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

  test("the recorded PR and CI head must still match, not their same-head health", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)

    const threadId = createThread(storage, 1)
    const first = parseLinkUrl("https://github.com/fixture/project/pull/1")
    const next = parseLinkUrl("https://github.com/fixture/project/pull/2")

    if (!first || !next) throw new Error("expected PR links")

    expect(chatLinkIdentityMatches(storage, threadId, null)).toBe(true)
    saveChatLink(storage, threadId, { ...first, branch: "topic", source: "branch" }, 10)

    const original = chatLinkOf(storage, threadId)

    if (!original) throw new Error("expected a link row")

    expect(chatLinkIdentityMatches(storage, threadId, null)).toBe(false)
    saveLinkHealth(storage, threadId, { ...linkHealth(original), ciSha: "old-head" }, 11)

    const snapshot = chatLinkOf(storage, threadId)

    if (!snapshot) throw new Error("expected a link row")

    const health = linkHealth(snapshot)

    saveLinkHealth(storage, threadId, { ...health, ci: "failing" }, 12)
    expect(chatLinkIdentityMatches(storage, threadId, snapshot)).toBe(true)
    saveLinkHealth(storage, threadId, { ...health, ciSha: "new-head" }, 13)
    expect(chatLinkIdentityMatches(storage, threadId, snapshot)).toBe(false)

    saveChatLink(storage, threadId, { ...next, branch: "topic", source: "branch" }, 14)
    saveLinkHealth(storage, threadId, health, 15)
    expect(chatLinkIdentityMatches(storage, threadId, snapshot)).toBe(false)

    deleteChatLink(storage, threadId)
    expect(chatLinkIdentityMatches(storage, threadId, snapshot)).toBe(false)
  })

  test("a failed replacement keeps the old link and a retry starts with fresh health", () => {
    const { storage, close } = sqliteStorage()

    cleanup.push(close)
    applyMigrations(storage, BOT_AGENT_MIGRATIONS)

    const threadId = createThread(storage, 1)
    const first = parseLinkUrl("https://github.com/fixture/project/pull/1")
    const next = parseLinkUrl("https://github.com/fixture/project/pull/2")

    if (!first || !next) throw new Error("expected PR links")

    saveChatLink(storage, threadId, { ...first, branch: "topic", source: "user" }, 10)

    const original = chatLinkOf(storage, threadId)

    if (!original) throw new Error("expected a link row")

    saveLinkHealth(
      storage,
      threadId,
      {
        ...linkHealth(original),
        title: "Old fixture PR",
        state: "closed",
        ci: "failing",
        ciSha: "head",
        review: "approved",
      },
      11,
    )
    setLinkAutoFix(storage, threadId, true)
    recordLinkWake(storage, threadId, { at: 12, sha: "head", fix: true })

    const before = chatLinkOf(storage, threadId)
    const replacement = { ...next, branch: "topic", source: "branch" } as const

    storage.sql.exec(`CREATE TRIGGER fail_link_insert BEFORE INSERT ON chat_links
      BEGIN SELECT RAISE(ABORT, 'Fixture link insert failed'); END`)
    expect(() => saveChatLink(storage, threadId, replacement, 13)).toThrow(
      "Fixture link insert failed",
    )
    expect(chatLinkOf(storage, threadId)).toEqual(before)
    expect(linkWakesSince(storage, threadId, 0)).toBe(1)

    storage.sql.exec("DROP TRIGGER fail_link_insert")
    saveChatLink(storage, threadId, replacement, 13)
    expect(chatLinkOf(storage, threadId)).toMatchObject({
      ref: next.ref,
      source: "branch",
      state: "open",
      title: null,
      ci: null,
      ci_sha: null,
      review: null,
      auto_fix: 0,
      fix_attempts: 0,
      woke_sha: null,
      created_at: 13,
    })
    expect(linkWakesSince(storage, threadId, 0)).toBe(1)
  })
})

function indexFixture() {
  const db = sqliteStorage()

  cleanup.push(db.close)
  applyMigrations(db.storage, BOT_AGENT_MIGRATIONS)
  db.storage.sql.exec(
    "INSERT INTO threads (id, title, created_at) VALUES (1, NULL, 0), (2, NULL, 0)",
  )

  const pending = new Map<number, Promise<void>>()
  const index = new Map<number, string[]>()
  const put = (threadId: number, ref: string) =>
    saveChatLink(
      db.storage,
      threadId,
      {
        kind: "linear_issue",
        ref,
        url: `https://fixture.test/${ref}`,
        branch: null,
        source: "user",
      },
      1,
    )

  const writer = (threadId: number) => async (keys: string[]) => {
    index.set(threadId, keys)
  }

  return { storage: db.storage, pending, index, put, writer }
}

test("chat link indexing waits only for the same thread and reads after resolving the writer", async () => {
  const { storage, pending, index, put, writer } = indexFixture()
  const sendingOld = Promise.withResolvers<void>()
  const finishOld = Promise.withResolvers<void>()
  const resolvingNew = Promise.withResolvers<void>()
  const finishLookup = Promise.withResolvers<void>()
  const writes: Promise<void>[] = []

  try {
    put(1, "FIX-1")
    put(2, "FIX-9")

    const first = syncChatLinkIndex(storage, pending, 1, async () => async (keys) => {
      sendingOld.resolve()
      await finishOld.promise
      await writer(1)(keys)
    })

    writes.push(first)

    await sendingOld.promise
    put(1, "FIX-2")

    let resolving = false
    const second = syncChatLinkIndex(storage, pending, 1, async () => {
      resolving = true
      resolvingNew.resolve()
      await finishLookup.promise

      return writer(1)
    })

    writes.push(second)

    await syncChatLinkIndex(storage, pending, 2, async () => writer(2))
    expect(index.get(2)).toEqual(["linear:FIX-9"])
    expect(resolving).toBe(false)

    finishOld.resolve()
    await resolvingNew.promise
    expect(index.get(1)).toEqual(["linear:FIX-1"])
    expect(pending.get(1)).toBe(second)

    deleteChatLink(storage, 1)
    finishLookup.resolve()
    await Promise.all([first, second])

    expect(index.get(1)).toEqual([])
    expect(pending.size).toBe(0)
  } finally {
    finishOld.resolve()
    finishLookup.resolve()
    await Promise.allSettled(writes)
  }
})

test("a failed index write rejects its own caller without blocking the next one", async () => {
  const { storage, pending, index, put, writer } = indexFixture()
  const failure = new Error("Index write failed")

  put(1, "FIX-1")

  const first = syncChatLinkIndex(storage, pending, 1, async () => async () => {
    throw failure
  })
  const next = syncChatLinkIndex(storage, pending, 1, async () => writer(1))
  const results = await Promise.allSettled([first, next])

  expect(results).toEqual([
    { status: "rejected", reason: failure },
    { status: "fulfilled", value: undefined },
  ])
  expect(index.get(1)).toEqual(["linear:FIX-1"])
  expect(pending.size).toBe(0)
})
