import { afterEach, describe, expect, test } from "bun:test"

import { cardNeedsUser, DESK_DAILY_CAP, deskRunText, isShowing } from "@vex/core/chat/desk"
import { parseDeskPost } from "@vex/core/chat/desk-tools"
import type { BotDeskPostInput } from "@vex/core/protocol/desk"
import { applyMigrations } from "@vex/server/database/durable-migrations"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  dismissDeskCard,
  listDeskCards,
  markActed,
  nextSnoozeEnd,
  postDeskCard,
  snoozeDeskCard,
} from "./desk-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  return storage
}

const post = (
  callId: string,
  actions: BotDeskPostInput["card"]["actions"] = [],
): BotDeskPostInput => ({
  botId: 1,
  threadId: 2,
  turnId: 3,
  callId,
  card: {
    title: "Invoice from Acme is overdue",
    why: "Routine: weekly invoices",
    found: "Due 3 Nov, unpaid.",
    sources: [{ label: "Invoice", url: "https://acme.example/invoices/7" }],
    actions,
  },
})

describe("desk store", () => {
  test("posts a card once per tool call, with action ids", () => {
    const storage = setup()

    const reply = {
      label: "Send reminder",
      prompt: "Email Acme a reminder",
      preview: "Hi…",
      tool: "gmail__send",
    }

    const first = postDeskCard(storage, post("c1", [reply]), 1000)
    const again = postDeskCard(storage, post("c1", [reply]), 2000)

    expect(first.status).toBe("posted")
    expect(again.status).toBe("replay")
    expect(listDeskCards(storage)).toHaveLength(1)
    expect(listDeskCards(storage)[0]?.actions[0]?.id).toBe("a1")
  })

  test("stops a bot past the daily cap", () => {
    const storage = setup()

    for (let index = 0; index < DESK_DAILY_CAP; index++) {
      expect(postDeskCard(storage, post(`c${index}`), 1000 + index).status).toBe("posted")
    }

    expect(postDeskCard(storage, post("over"), 5000).status).toBe("capped")
  })

  test("an action runs once; dismiss and snooze close or hide it", () => {
    const storage = setup()
    const posted = postDeskCard(storage, post("c1", [{ label: "Do it", prompt: "Do it" }]), 1000)

    if (posted.status === "capped") throw new Error("capped")

    expect(markActed(storage, posted.card.id, "a1", 2000)).toBe(true)
    expect(markActed(storage, posted.card.id, "a1", 2001)).toBe(false)

    const other = postDeskCard(storage, post("c2"), 1000)

    if (other.status === "capped") throw new Error("capped")

    snoozeDeskCard(storage, other.card.id, 9000)
    expect(nextSnoozeEnd(storage, 3000)).toBe(9000)

    dismissDeskCard(storage, other.card.id, 4000)
    expect(listDeskCards(storage).map((card) => card.status)).toEqual(["dismissed", "acted"])
  })
})

describe("desk rules", () => {
  test("a snoozed card shows again when its time comes; only cards with actions need the user", () => {
    const card = {
      id: "x",
      botId: 1,
      threadId: 1,
      turnId: 1,
      title: "t",
      why: "w",
      found: "f",
      sources: [],
      actions: [],
      status: "snoozed" as const,
      snoozeUntil: 100,
      createdAt: 0,
      actedActionId: null,
      actedTurnId: null,
    }

    expect(isShowing(card, 50)).toBe(false)
    expect(isShowing(card, 100)).toBe(true)
    expect(cardNeedsUser(card, 100)).toBe(false)
    expect(
      cardNeedsUser({ ...card, actions: [{ id: "a1", label: "Go", prompt: "Go" }] }, 100),
    ).toBe(true)
  })

  test("the run text carries the offer, the request and the draft", () => {
    const text = deskRunText(
      { title: "Overdue invoice" },
      { id: "a1", label: "Send reminder", prompt: "Email Acme", preview: "Hi Acme" },
    )

    expect(text).toContain('[From your Desk] On the card "Overdue invoice"')
    expect(text).toContain("Email Acme")
    expect(text).toContain("Hi Acme")
  })

  test("a bad post names the field to fix", () => {
    expect(parseDeskPost({ title: "x", why: "y" })).toEqual({
      error: expect.stringContaining("found"),
    })
  })
})
