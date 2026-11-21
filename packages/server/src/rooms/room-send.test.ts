import { afterEach, expect, test } from "bun:test"

import { ROOM_AGENT_MIGRATIONS } from "@vex/server/database/room-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { latestRoomMessages } from "./room-log"
import { acceptRoomSend } from "./room-send"

const cleanups: (() => void)[] = []
const message = {
  clientId: "same-draft",
  text: "Read this note",
  attachments: [
    { id: "00000000-0000-4000-8000-000000000001", name: "note.txt", mime: "text/plain", size: 8 },
  ],
  at: 10,
}

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function fixture() {
  const { storage, close } = sqliteStorage()
  const effects: string[] = []

  cleanups.push(close)
  applyMigrations(storage, ROOM_AGENT_MIGRATIONS)

  return {
    storage,
    effects,
    admit: {
      busy: () => null,
      startRound: () => {
        effects.push("start")
      },
      publish: () => {
        effects.push("publish")
      },
    },
    receipts: () => storage.sql.exec("SELECT client_id FROM client_ids").toArray(),
  }
}

test("an unsuccessful message insert leaves no receipt and allows the same draft to retry", () => {
  const { storage, effects, admit, receipts } = fixture()

  storage.sql.exec(
    "CREATE TRIGGER reject_message BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT, 'write unavailable'); END",
  )
  expect(() => acceptRoomSend(storage, message, admit)).toThrow("write unavailable")
  expect(receipts()).toEqual([])
  expect(latestRoomMessages(storage, 10)).toEqual([])
  expect(effects).toEqual([])

  storage.sql.exec("DROP TRIGGER reject_message")
  acceptRoomSend(storage, message, admit)
  acceptRoomSend(storage, message, admit)

  expect(receipts()).toEqual([{ client_id: message.clientId }])
  expect(latestRoomMessages(storage, 10)).toEqual([
    expect.objectContaining({ text: message.text, attachments: message.attachments }),
  ])
  expect(effects).toEqual(["start", "publish"])
})

test("socket publication failure cannot lose an accepted room message or its round", () => {
  const { storage, effects, admit, receipts } = fixture()
  const unavailable = () => {
    throw new Error("socket unavailable")
  }

  acceptRoomSend(storage, message, { ...admit, publish: unavailable })
  acceptRoomSend(storage, message, { ...admit, busy: () => "room still busy" })

  expect(receipts()).toHaveLength(1)
  expect(latestRoomMessages(storage, 10)).toHaveLength(1)
  expect(effects).toEqual(["start"])
})

test("a new draft rejected as busy does not consume its retry receipt", () => {
  const { storage, effects, admit, receipts } = fixture()

  expect(() =>
    acceptRoomSend(storage, message, { ...admit, busy: () => "still answering" }),
  ).toThrow("still answering")
  expect(receipts()).toEqual([])
  expect(effects).toEqual([])
})
