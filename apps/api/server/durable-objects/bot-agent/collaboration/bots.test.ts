import { afterEach, expect, test } from "bun:test"

import { errorMessage } from "@vex/core/shared/errors"
import { listThreads } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { type BotHost, initialState } from "../host"
import type { BackgroundTurn, BackgroundTurnInput } from "../types"
import { roomMessage } from "./bots"

const USER_ID = "fixture-user"
const BOT_ID = 7
const ROOM = { id: 3, name: "Fixture Room" }
const MESSAGE = "fixture room message"
const REFUSAL = "Could not confirm this bot is still in the room."
const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function unexpectedCapability(): never {
  throw new Error("Unexpected fixture capability")
}

function fixture(result: BackgroundTurn = { status: "ran", turnId: 1, reply: "fixture reply" }) {
  const { storage, close } = sqliteStorage()
  const turns: BackgroundTurnInput[] = []
  const broadcasts: Parameters<BotHost["broadcast"]>[0][] = []
  const env: Partial<Env> = {}

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const host: BotHost = {
    name: `${USER_ID}:${BOT_ID}`,
    // SAFETY: these calls have no attachments and supply the room authority seam.
    env: env as Env,
    storage,
    state: initialState(),
    sql: <Row>(
      parts: TemplateStringsArray,
      ...values: (string | number | boolean | null)[]
    ): Row[] => {
      const bindings = values.map((value) => {
        if (value === true) return 1

        if (value === false) return 0

        return value
      })

      return storage.sql
        .exec<Row & Record<string, SqlStorageValue>>(parts.join("?"), ...bindings)
        .toArray()
    },
    broadcast: (message) => {
      broadcasts.push(message)
    },
    schedule: unexpectedCapability,
    getConnections: unexpectedCapability,
    waitUntil: unexpectedCapability,
    runTurn: unexpectedCapability,
    drainQueue: unexpectedCapability,
    backgroundTurn: async (input) => {
      turns.push(input)

      return result
    },
  }

  return { host, turns, broadcasts }
}

test("the owner's current room member can open its room thread and answer", async () => {
  const { host, turns, broadcasts } = fixture()

  const answer = await roomMessage(
    host,
    ROOM,
    MESSAGE,
    "fixture-message",
    [],
    async (_env, userId, roomId) => {
      expect([userId, roomId]).toEqual([USER_ID, ROOM.id])

      return [BOT_ID]
    },
  )

  expect(answer).toEqual({ text: "fixture reply", files: [], views: [] })
  expect(listThreads(host.storage).map(({ title }) => title)).toEqual(["Room · Fixture Room"])
  expect(turns).toHaveLength(1)
  expect(turns[0]).toMatchObject({ text: MESSAGE, clientId: "fixture-message", attachments: [] })
  expect(broadcasts).toHaveLength(1)
})

test.each(["busy", "duplicate"] as const)(
  "a current member still returns null if its turn is %s",
  async (status) => {
    const { host, turns } = fixture({ status })

    expect(
      await roomMessage(host, ROOM, MESSAGE, "fixture-message", [], async () => [BOT_ID]),
    ).toBeNull()
    expect(turns).toHaveLength(1)
  },
)

test("a roster that changes while authority is pending leaves the bot thread untouched", async () => {
  const { host, turns, broadcasts } = fixture()
  const checking = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  let roster = [BOT_ID]
  const pending = roomMessage(host, ROOM, MESSAGE, "fixture-message", [], async () => {
    checking.resolve()
    await resume.promise

    return roster
  }).catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  try {
    await checking.promise
    expect(listThreads(host.storage)).toEqual([])
    expect(turns).toEqual([])
    roster = [BOT_ID + 1]
  } finally {
    resume.resolve()
  }

  expect(await pending).toBe(REFUSAL)
  expect(listThreads(host.storage)).toEqual([])
  expect(broadcasts).toEqual([])
  expect(turns).toEqual([])
})

test.each(["missing", "unavailable"])(
  "a room message is refused without side effects when its authority is %s",
  async (state) => {
    const { host, turns, broadcasts } = fixture()
    const answer = await roomMessage(host, ROOM, MESSAGE, "fixture-message", [], async () => {
      if (state === "unavailable") throw new Error("Fixture authority unavailable")

      return null
    }).catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

    expect(answer).toBe(REFUSAL)
    expect(listThreads(host.storage)).toEqual([])
    expect(broadcasts).toEqual([])
    expect(turns).toEqual([])
  },
)
