import { afterEach, expect, test } from "bun:test"

import { REQUEST_SECRET } from "@vex/core/tools/secrets"
import type { SecretRequest } from "@vex/core/vault/schema"
import { cardById } from "@vex/server/chat/card-queries"
import { appendEvent } from "@vex/server/chat/event-store"
import { createThread, startTurn } from "@vex/server/chat/thread-store"
import { BOT_AGENT_MIGRATIONS, SecretRow } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import type { Sealed } from "@vex/server/vault/sealing"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  checkSecretSlot,
  commitSecretCard,
  replaceSealedSecret,
  saveSealedSecret,
  secretStillMatches,
} from "./secret-card-store"

const cleanups: Array<() => void> = []
const request: SecretRequest = {
  name: "test-value",
  origin: "https://example.com",
  placement: { kind: "header", name: "X-Test", template: "{value}" },
  purpose: "Local storage fixture",
}
const sealed = (marker: number): Sealed => ({
  iv: new Uint8Array(12).buffer,
  ciphertext: new Uint8Array([marker]).buffer,
})

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function fixture(hasSecret = true) {
  const { storage, close } = sqliteStorage()

  cleanups.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)
  const threadId = createThread(storage, 1)
  const turnId = startTurn(storage, threadId, 2)

  appendEvent(storage, {
    threadId,
    turnId,
    at: 3,
    event: {
      type: "approval",
      cardId: "card",
      action: REQUEST_SECRET.name,
      detail: request.purpose,
    },
  })

  if (hasSecret) saveSealedSecret(storage, request, sealed(1), 4)

  const card = cardById(storage, "card")

  if (!card) throw new Error("Expected a card")

  return {
    storage,
    card,
    stored: () => SecretRow.parse(storage.sql.exec("SELECT * FROM secrets").one()),
  }
}

test("expiry before sealing finishes prevents any change to the stored value", async () => {
  const { storage, card, stored } = fixture()
  const expected = stored()
  const sealing = Promise.withResolvers<Sealed>()
  const write = sealing.promise
    .then((box) => commitSecretCard(storage, card, request, expected, box, () => true))
    .catch((cause: unknown) => cause)

  appendEvent(storage, {
    threadId: card.thread_id,
    turnId: card.turn_id,
    at: 5,
    event: { type: "answer", cardId: card.id, decision: "expired" },
  })
  sealing.resolve(sealed(2))

  expect(await write).toEqual(
    new Error("conflict: This request is closed. Ask the bot to request it again."),
  )
  expect(stored().ciphertext).toEqual(sealed(1).ciphertext)
  expect(cardById(storage, card.id)?.state).toBe("expired")
})

test("a stopped turn cannot save through a card whose expiry could not be recorded", () => {
  const { storage, card, stored } = fixture()

  expect(() => commitSecretCard(storage, card, request, stored(), sealed(2), () => false)).toThrow(
    "conflict",
  )
  expect(stored().ciphertext).toEqual(sealed(1).ciphertext)
  expect(cardById(storage, card.id)?.state).toBe("open")
})

test("failure to commit the answer rolls back the secret bytes", () => {
  const { storage, card, stored } = fixture()

  storage.sql.exec(
    "CREATE TRIGGER reject_answer BEFORE INSERT ON events WHEN NEW.type = 'answer' BEGIN SELECT RAISE(ABORT, 'answer unavailable'); END",
  )
  expect(() => commitSecretCard(storage, card, request, stored(), sealed(2), () => true)).toThrow(
    "answer unavailable",
  )
  expect(stored().ciphertext).toEqual(sealed(1).ciphertext)
  expect(cardById(storage, card.id)?.state).toBe("open")
})

test("successful commit stores the bytes and emits only a secret-free answer", () => {
  const { storage, card, stored } = fixture()
  const saved = commitSecretCard(storage, card, request, stored(), sealed(2), () => true)

  expect(saved.record.event).toEqual({ type: "answer", cardId: card.id, decision: "allow" })
  expect(stored().ciphertext).toEqual(sealed(2).ciphertext)
  expect(cardById(storage, card.id)?.state).toBe("allowed")
})

test.each(["removed", "replaced", "created"] as const)(
  "a slot %s while sealing leaves the card open and its current value unchanged",
  async (change) => {
    const { storage, card, stored } = fixture(change !== "created")
    const expected = change === "created" ? null : stored()
    const events = () => storage.sql.exec("SELECT type, payload FROM events ORDER BY seq").toArray()
    const before = events()
    const sealing = Promise.withResolvers<Sealed>()
    const write = sealing.promise
      .then((box) => commitSecretCard(storage, card, request, expected, box, () => true))
      .catch((cause: unknown) => cause)

    if (change === "removed") {
      storage.sql.exec("DELETE FROM secrets WHERE name = ?", request.name)
    } else if (change === "replaced") {
      replaceSealedSecret(storage, stored(), sealed(2), 5)
    } else {
      saveSealedSecret(storage, request, sealed(2), 5)
    }

    expect(() => checkSecretSlot(storage, request.name, expected)).toThrow("conflict")
    sealing.resolve(sealed(3))
    expect(await write).toEqual(
      new Error("conflict: This secret changed while you were saving it. Try again."),
    )
    expect(events()).toEqual(before)
    expect(cardById(storage, card.id)?.state).toBe("open")

    const current = change === "removed" ? null : stored()

    if (current) expect(current.ciphertext).toEqual(sealed(2).ciphertext)
    else expect(storage.sql.exec("SELECT name FROM secrets").toArray()).toEqual([])

    checkSecretSlot(storage, request.name, current)
    const retry = commitSecretCard(storage, card, request, current, sealed(4), () => true)

    expect(retry.record.event).toEqual({ type: "answer", cardId: card.id, decision: "allow" })
    expect(stored().ciphertext).toEqual(sealed(4).ciphertext)
    expect(cardById(storage, card.id)?.state).toBe("allowed")
  },
)

test("a settings replacement finishing after deletion cannot recreate the value", async () => {
  const { storage, stored } = fixture()
  const expected = stored()
  const sealing = Promise.withResolvers<Sealed>()
  const save = sealing.promise
    .then((box) => replaceSealedSecret(storage, expected, box, 10))
    .catch((cause: unknown) => cause)

  storage.sql.exec("DELETE FROM secrets WHERE name = ?", expected.name)
  sealing.resolve(sealed(2))

  expect(await save).toEqual(
    new Error("conflict: This secret changed or was removed. Refresh Settings and try again."),
  )
  expect(storage.sql.exec("SELECT name FROM secrets").toArray()).toEqual([])
})

test("a settings replacement cannot overwrite a newer commit and its binding", () => {
  const { storage, stored } = fixture()
  const expected = stored()
  const binding = { ...request, origin: "https://example.org" }

  saveSealedSecret(storage, binding, sealed(2), 5)

  expect(() => replaceSealedSecret(storage, expected, sealed(3), 6)).toThrow("conflict")
  expect(stored().origin).toBe(binding.origin)
  expect(stored().ciphertext).toEqual(sealed(2).ciphertext)
})

test("a settings replacement that matches the original row preserves its binding", () => {
  const { storage, stored } = fixture()
  const expected = stored()
  const result = replaceSealedSecret(storage, expected, sealed(2), 5)

  expect(result).toEqual({ ...expected, ...sealed(2), updated_at: 5 })
})

test("the outbound check accepts only the currently stored sealed identity", () => {
  const { storage, stored } = fixture()
  const original = stored()

  expect(secretStillMatches(storage, original.name, original)).toBe(true)

  const next = replaceSealedSecret(storage, original, sealed(2), 5)

  expect(secretStillMatches(storage, original.name, original)).toBe(false)
  expect(secretStillMatches(storage, next.name, next)).toBe(true)
  storage.sql.exec("DELETE FROM secrets WHERE name = ?", next.name)
  expect(secretStillMatches(storage, next.name, next)).toBe(false)
})
