import { afterEach, expect, spyOn, test } from "bun:test"

import { VECTOR_ORB } from "@vex/core/bots/avatars"
import { Bot } from "@vex/core/bots/schema"
import { CHECK_LEASE_MS } from "@vex/core/commitments/checks"
import { WORKING_GRACE_MS } from "@vex/core/inbox/lifecycle"
import { type InboxItem, InboxMessage } from "@vex/core/inbox/schema"
import { approvalNotice } from "@vex/core/notify/push-messages"
import { checkHistory, claimCheck, setCommitmentChecks } from "@vex/server/commitments/check-store"
import { createCommitment, getCommitment } from "@vex/server/commitments/store"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"
import type { Agent } from "agents"

import { HubCommitments } from "./commitments"
import { HubInbox } from "./inbox"
import { HubNotifications } from "./notifications"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const bot = Bot.parse({
  id: 1,
  name: "Helper",
  role: "",
  avatar: VECTOR_ORB,
  engineId: "workers-ai",
  model: "default",
  createdAt: 1,
  mcpServerIds: [],
  toolsOff: [],
  skillIds: [],
  runnerId: null,
  starterPrompts: [],
  kind: "bot",
})

/** The hub's scheduler, which these tests never fire. */
const noSchedule = async () => {}
const noSchedules = async () => []
const noCancel = async () => {}
const onlyBot = () => bot
const allBots = () => [bot]

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  const sql: Agent<Env>["sql"] = <T>(
    strings: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    const bindings = values.map((value) => {
      if (value === true) return 1

      if (value === false) return 0

      return value
    })

    return storage.sql
      .exec<T & Record<string, SqlStorageValue>>(strings.join("?"), ...bindings)
      .toArray()
  }
  const broadcasts: string[] = []
  const background: Promise<void>[] = []
  const broadcast = (message: string) => {
    broadcasts.push(message)
  }
  const waitUntil = (task: Promise<void>) => {
    background.push(task)
  }
  const shared = {
    storage,
    getBot: onlyBot,
    listBots: allBots,
    broadcast,
    waitUntil,
    schedule: noSchedule,
    listSchedules: noSchedules,
    cancelSchedule: noCancel,
  }
  const notifications = new HubNotifications({
    ...shared,
    env: { VEX_ORIGIN: "https://app.tryvex.cc" },
    sql,
    hasBot: (id) => id === bot.id,
    hasRoom: () => false,
    hasConnections: () => true,
    hasOpenCard: async () => false,
    hasOpenPermissionRequest: async () => false,
    sessionCanNotify: async () => false,
  })

  return { ...shared, sql, notifications, broadcasts, background }
}

test("notification delivery rechecks cards and suppresses resolved approvals", async () => {
  const { notifications, broadcasts } = setup()

  notifications.queueNotice(approvalNotice(bot, "write", "card-1", false))
  await notifications.drainNotifications()

  expect(broadcasts).toEqual([])
  expect(notifications.notificationHistory()[0]).toMatchObject({
    suppressed: 1,
    sent: 0,
    pending: 0,
  })
})

test("commitment transition and its notice roll back together if synchronous enqueue fails", async () => {
  const setupResult = setup()
  const { storage, notifications, broadcasts } = setupResult
  const actor = { botId: 1, threadId: 2, turnId: 3, callId: "create" }
  const item = createCommitment(
    storage,
    {
      title: "Refund",
      condition: "Received",
      waitingOn: "external",
    },
    actor,
    Date.now(),
  )
  const commitments = new HubCommitments({
    ...setupResult,
    commitmentChat: async () => ({ threadId: 2 }),
    runCommitmentCheck: async () => ({ report: null, threadId: null, running: false }),
    queueNotice: (notice) => {
      notifications.queueNotice(notice)

      throw new Error("enqueue failed")
    },
    kickNotifications: () => {
      throw new Error("must not kick after rollback")
    },
  })

  const result = await commitments
    .botCommitment({
      actor: { ...actor, callId: "resolve" },
      command: {
        kind: "change",
        input: {
          id: item.id,
          revision: item.revision,
          action: "resolve",
          note: "Received",
          evidence: "Bank receipt",
        },
      },
    })
    .catch((cause: unknown) => cause)

  expect(result).toMatchObject({ message: "enqueue failed" })

  expect(getCommitment(storage, item.id)).toEqual(item)
  expect(notifications.notificationHistory()).toEqual([])
  expect(broadcasts).toEqual([])
})

test("a check still running stays leased until its bot hands over the report", async () => {
  const setupResult = setup()
  const { storage } = setupResult
  const actor = { botId: 1, threadId: 2, turnId: 3, callId: "create" }
  const created = createCommitment(
    storage,
    { title: "Refund", condition: "Received", waitingOn: "external" },
    actor,
    Date.now(),
  )
  const item = setCommitmentChecks(
    storage,
    {
      id: created.id,
      revision: created.revision,
      checkPrompt: "Look for the refund",
      schedule: null,
      timezone: "UTC",
      paused: false,
    },
    Date.now(),
  )
  const asked: string[] = []
  const commitments = new HubCommitments({
    ...setupResult,
    commitmentChat: async () => ({ threadId: 2 }),
    runCommitmentCheck: async (_botId, input) => {
      asked.push(input.checkId)

      return { report: null, threadId: 2, running: true }
    },
    queueNotice: () => {},
    kickNotifications: () => {},
  })
  // Leased long enough ago that the scheduled run takes it now.
  const check = claimCheck(storage, item, Date.now() - CHECK_LEASE_MS - 1)

  await commitments.runCommitmentChecks()

  expect(asked).toEqual([check.id])
  expect(checkHistory(storage, item.id)[0]?.state).toBe("running")

  commitments.finishCheck({
    checkId: check.id,
    report: { outcome: "progress", note: "Refund is processing", evidence: "" },
    threadId: 2,
  })

  expect(checkHistory(storage, item.id)[0]?.state).toBe("finished")
})

test("inbox retains ended work only for known bots and only through the grace timer", async () => {
  const { storage, sql, broadcast, broadcasts, schedule } = setup()
  const other = { ...bot, id: 2, name: "Other helper" }
  let bots = [bot, other]
  let now = 1000
  let reads = 0
  const timers: (() => void)[] = []
  const inbox = new HubInbox({
    storage,
    sql,
    listBots: () => bots,
    broadcast,
    schedule,
    now: () => now,
    defer: (callback) => {
      timers.push(callback)

      return () => {}
    },
    inboxItems: async () => {
      reads++

      return []
    },
  })
  const working: InboxItem = {
    botId: bot.id,
    threadId: 2,
    threadTitle: "Task",
    kind: "working",
    text: "Working",
    at: now,
  }

  for (const { id } of bots) {
    inbox.setBotInbox(id, [{ ...working, botId: id }])
    inbox.setBotInbox(id, [{ ...working, botId: id, kind: "unread", text: "Done", at: now + 1 }])
  }

  const visible = async () => (await inbox.inbox()).map(({ botId, kind }) => [botId, kind])

  expect(await visible()).toEqual([
    [bot.id, "working"],
    [other.id, "working"],
  ])
  expect(reads).toBe(0)
  expect(timers).toHaveLength(2)

  bots = [other]
  expect(await visible()).toEqual([[other.id, "working"]])

  inbox.setBotInbox(bot.id, [working])
  inbox.setBotInbox(bot.id, [{ ...working, kind: "unread", text: "Late result", at: now + 2 }])

  const latest = InboxMessage.parse(JSON.parse(broadcasts.at(-1) ?? "null"))

  expect(latest.items.map(({ botId, kind }) => [botId, kind])).toEqual([[other.id, "working"]])

  now += WORKING_GRACE_MS + 50

  for (const callback of timers) callback()

  expect(await visible()).toEqual([[other.id, "unread"]])
})

/** One read of a bot's inbox items that the test answers. */
interface PendingRead {
  resolve: (items: InboxItem[]) => void
  reject: (cause: Error) => void
}

/** An inbox whose reads from the bot answer when the test says. */
function pendingReads(knownBots?: () => Bot[], afterBroadcast?: () => void) {
  const { storage, sql, listBots, broadcast, broadcasts, schedule } = setup()
  const reads: PendingRead[] = []
  const timers: { callback: () => void; ms: number; canceled: boolean }[] = []
  const inbox = new HubInbox({
    storage,
    sql,
    listBots: knownBots ?? listBots,
    broadcast(message) {
      broadcast(message)
      afterBroadcast?.()
    },
    schedule,
    now: () => 1000,
    defer(callback, ms) {
      const timer = { callback, ms, canceled: false }

      timers.push(timer)

      return () => {
        timer.canceled = true
      }
    },
    inboxItems: () =>
      new Promise<InboxItem[]>((resolve, reject) => {
        reads.push({ resolve, reject })
      }),
  })

  return { inbox, reads, timers, storage, broadcasts }
}

const unread: InboxItem = {
  botId: 1,
  threadId: 2,
  threadTitle: "Task",
  kind: "unread",
  text: "Done",
  at: 900,
}

test("a rejected inbox update leaves the original pin intact and can be retried", async () => {
  const { inbox, storage } = pendingReads()
  const target = { botId: bot.id, threadId: unread.threadId }
  const other = { ...target, threadId: target.threadId + 1 }
  const visible = async () =>
    (await inbox.inbox()).map(({ threadId, pinned }) => [threadId, pinned])
  const bothPinned = [
    [target.threadId, true],
    [other.threadId, true],
  ]

  inbox.setBotInbox(bot.id, [unread, { ...unread, threadId: other.threadId }])
  expect(await inbox.updateInboxThread({ ...target, action: { type: "pin" } })).toBeNull()
  await inbox.updateInboxThread({ ...other, action: { type: "pin" } })
  expect(await visible()).toEqual(bothPinned)

  storage.sql.exec(`CREATE TRIGGER fail_inbox_done BEFORE INSERT ON inbox_threads
    WHEN NEW.done_at IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Fixture inbox update failed'); END`)
  const done = { ...target, action: { type: "done" as const } }
  const failure = await inbox.updateInboxThread(done).catch((cause: unknown) => cause)

  expect(failure).toMatchObject({ message: "Fixture inbox update failed" })
  expect(await visible()).toEqual(bothPinned)

  storage.sql.exec("DROP TRIGGER fail_inbox_done")
  const previous = await inbox.updateInboxThread(done)

  expect(previous).toEqual({ pinnedAt: 1000, snoozedAt: null, snoozedUntil: null, doneAt: null })
  expect(await visible()).toEqual([[other.threadId, true]])

  await inbox.restoreInboxThread({ ...target, state: previous })
  expect(await visible()).toEqual(bothPinned)
  await inbox.updateInboxThread({ ...target, action: { type: "unpin" } })
  expect(await visible()).toEqual([
    [target.threadId, false],
    [other.threadId, true],
  ])
  expect(
    storage.sql
      .exec(
        "SELECT 1 FROM inbox_threads WHERE bot_id = ? AND thread_id = ?",
        bot.id,
        target.threadId,
      )
      .toArray(),
  ).toEqual([])
})

test("a newer active item retires only its chat's old working hold", async () => {
  const { inbox } = pendingReads()
  const working = { ...unread, kind: "working" as const, text: "First run" }
  const other = { ...unread, threadId: 3 }
  const itemOf = async (threadId: number) =>
    (await inbox.inbox()).find((item) => item.threadId === threadId)
  const report = (item: InboxItem) => inbox.setBotInbox(bot.id, [item, other])

  inbox.setBotInbox(bot.id, [working, { ...working, threadId: other.threadId }])
  report({ ...unread, at: 910 })
  expect(await itemOf(working.threadId)).toMatchObject({ kind: "working", text: "First run" })

  report({ ...unread, kind: "limit", text: "Review usage", at: 920 })
  expect(await itemOf(working.threadId)).toMatchObject({ kind: "limit", text: "Review usage" })

  report({ ...unread, text: "Finished after review", at: 930 })
  expect(await itemOf(working.threadId)).toMatchObject({
    kind: "unread",
    text: "Finished after review",
  })
  expect(await itemOf(other.threadId)).toMatchObject({ kind: "working", text: "First run" })

  report({ ...working, text: "Second run", at: 940 })
  report({ ...unread, text: "Finished second run", at: 950 })
  expect(await itemOf(working.threadId)).toMatchObject({ kind: "working", text: "Second run" })
})

test("inbox asks a bot again after a failed read", async () => {
  const { inbox, reads } = pendingReads()
  const first = inbox.inbox()

  reads[0]?.reject(new Error("bot asleep"))
  expect(await first).toEqual([])

  const second = inbox.inbox()

  expect(reads).toHaveLength(2)
  reads[1]?.resolve([unread])
  expect((await second).map((entry) => entry.text)).toEqual(["Done"])
})

test("inbox shares one read between callers waiting on the same bot", async () => {
  const { inbox, reads } = pendingReads()
  const first = inbox.inbox()
  const second = inbox.inbox()

  expect(reads).toHaveLength(1)
  reads[0]?.resolve([unread])
  expect((await first).map((entry) => entry.text)).toEqual(["Done"])
  expect((await second).map((entry) => entry.text)).toEqual(["Done"])
})

test("a pushed update releases all shared waiters before the older RPC answers", async () => {
  const { inbox, reads, timers } = pendingReads()
  const first = inbox.inbox()
  const second = inbox.inbox()

  inbox.setBotInbox(1, [{ ...unread, text: "Newer", at: 950 }])

  expect((await first).map((entry) => entry.text)).toEqual(["Newer"])
  expect((await second).map((entry) => entry.text)).toEqual(["Newer"])
  expect(timers[0]?.canceled).toBe(true)

  reads[0]?.resolve([unread])

  expect((await inbox.inbox()).map((entry) => entry.text)).toEqual(["Newer"])
  expect(reads).toHaveLength(1)
})

test("observed roster removal releases a hung read and discards its late answer", async () => {
  let bots = [bot]
  const { inbox, reads, timers } = pendingReads(() => bots)
  const old = inbox.inbox()

  bots = [{ ...bot, id: 2 }]
  const observing = inbox.inbox()

  // Observing the removal releases the old wait even while a new bot's read is pending.
  expect(await old).toEqual([])
  expect(timers[0]?.canceled).toBe(true)
  reads[1]?.resolve([])
  expect(await observing).toEqual([])

  bots = [bot]
  const current = inbox.inbox()

  expect(reads).toHaveLength(3)
  reads[2]?.resolve([{ ...unread, text: "Fresh" }])
  expect((await current).map(({ text }) => text)).toEqual(["Fresh"])
  reads[0]?.resolve([unread])
  expect((await inbox.inbox()).map(({ text }) => text)).toEqual(["Fresh"])
})

test("one timed-out bot does not hide other results and can be retried", async () => {
  const other = { ...bot, id: 2, name: "Other helper" }
  const { inbox, reads, timers } = pendingReads(() => [bot, other])
  const first = inbox.inbox()

  expect(reads).toHaveLength(2)
  expect(timers[0]?.ms).toBe(5_000)
  reads[1]?.resolve([{ ...unread, botId: other.id, text: "Other result" }])
  timers[0]?.callback()
  expect((await first).map(({ text }) => text)).toEqual(["Other result"])
  expect(timers[0]?.canceled).toBe(true)
  expect(timers[1]?.canceled).toBe(true)

  const retry = inbox.inbox()

  expect(reads).toHaveLength(3)
  // A callback already queued before it was canceled must not settle the retry.
  timers[0]?.callback()
  reads[0]?.resolve([unread])
  reads[2]?.resolve([{ ...unread, text: "Fresh result" }])
  expect((await retry).map(({ text }) => text)).toEqual(["Fresh result", "Other result"])
  expect(timers[2]?.canceled).toBe(true)
})

test.each(["works", "fails"] as const)(
  "a timed-out read restores its late result without retry even when broadcast %s",
  async (delivery) => {
    const { inbox, reads, timers, broadcasts } = pendingReads(undefined, () => {
      if (delivery === "fails") throw new Error("Fixture broadcast failed")
    })
    const first = inbox.inbox()
    const warning = spyOn(console, "warn").mockImplementation(() => {})

    try {
      timers[0]?.callback()
      expect(await first).toEqual([])
      expect(broadcasts).toHaveLength(0)

      const needsYou = { ...unread, kind: "limit" as const, text: "Review usage" }

      reads[0]?.resolve([needsYou])
      await Promise.resolve()

      expect(broadcasts).toHaveLength(1)
      expect(InboxMessage.parse(JSON.parse(broadcasts[0] ?? "null")).items).toEqual([
        { ...needsYou, pinned: false },
      ])
      expect(await inbox.inbox()).toEqual([{ ...needsYou, pinned: false }])
      expect(reads).toHaveLength(1)
      expect(warning.mock.calls).toEqual(
        delivery === "fails" ? [["Could not broadcast the updated inbox"]] : [],
      )
    } finally {
      warning.mockRestore()
    }
  },
)

test("a timed-out read's late answer cannot replace a pushed report", async () => {
  const { inbox, reads, timers, broadcasts } = pendingReads()
  const first = inbox.inbox()

  timers[0]?.callback()
  expect(await first).toEqual([])

  inbox.setBotInbox(bot.id, [{ ...unread, text: "Pushed result" }])
  reads[0]?.resolve([unread])
  await Promise.resolve()

  expect(broadcasts).toHaveLength(1)
  expect((await inbox.inbox()).map(({ text }) => text)).toEqual(["Pushed result"])
  expect(reads).toHaveLength(1)
})
