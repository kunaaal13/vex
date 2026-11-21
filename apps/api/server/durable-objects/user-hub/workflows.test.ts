import { afterEach, expect, test } from "bun:test"

import { VECTOR_ORB } from "@vex/core/bots/avatars"
import { Bot } from "@vex/core/bots/schema"
import { CHECK_LEASE_MS } from "@vex/core/commitments/checks"
import { WORKING_GRACE_MS } from "@vex/core/inbox/lifecycle"
import type { InboxItem } from "@vex/core/inbox/schema"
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

test("inbox retains ended work only through the grace timer and keeps pushed reports", async () => {
  const { storage, sql, listBots, broadcast, schedule } = setup()
  let now = 1000
  let reads = 0
  const timers: (() => void)[] = []
  const inbox = new HubInbox({
    storage,
    sql,
    listBots,
    broadcast,
    schedule,
    now: () => now,
    defer: (callback) => {
      timers.push(callback)
    },
    inboxItems: async () => {
      reads++

      return []
    },
  })
  const working: InboxItem = {
    botId: 1,
    threadId: 2,
    threadTitle: "Task",
    kind: "working",
    text: "Working",
    at: now,
  }

  inbox.setBotInbox(1, [working])
  inbox.setBotInbox(1, [{ ...working, kind: "unread", text: "Done", at: now + 1 }])
  expect((await inbox.inbox())[0]?.kind).toBe("working")
  expect(reads).toBe(0)
  expect(timers).toHaveLength(1)

  now += WORKING_GRACE_MS + 50
  timers[0]?.()

  expect((await inbox.inbox())[0]?.kind).toBe("unread")
})

/** One read of a bot's inbox items that the test answers. */
interface PendingRead {
  resolve: (items: InboxItem[]) => void
  reject: (cause: Error) => void
}

/** An inbox whose reads from the bot answer when the test says. */
function pendingReads() {
  const { storage, sql, listBots, broadcast, schedule } = setup()
  const reads: PendingRead[] = []
  const inbox = new HubInbox({
    storage,
    sql,
    listBots,
    broadcast,
    schedule,
    now: () => 1000,
    defer: () => {},
    inboxItems: async () =>
      new Promise<InboxItem[]>((resolve, reject) => {
        reads.push({ resolve, reject })
      }),
  })

  return { inbox, reads }
}

const unread: InboxItem = {
  botId: 1,
  threadId: 2,
  threadTitle: "Task",
  kind: "unread",
  text: "Done",
  at: 900,
}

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

test("a read that answers after a pushed update does not replace it", async () => {
  const { inbox, reads } = pendingReads()
  const pending = inbox.inbox()

  inbox.setBotInbox(1, [{ ...unread, text: "Newer", at: 950 }])
  reads[0]?.resolve([unread])

  expect((await pending).map((entry) => entry.text)).toEqual(["Newer"])
  expect((await inbox.inbox()).map((entry) => entry.text)).toEqual(["Newer"])
  expect(reads).toHaveLength(1)
})
