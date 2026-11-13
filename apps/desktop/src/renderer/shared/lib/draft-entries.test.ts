import { expect, test } from "bun:test"

import {
  DRAFT_TTL_MS,
  type DraftEntries,
  MAX_STORED_DRAFT_CHARS,
  MAX_STORED_DRAFTS,
  parseDrafts,
  pruneDrafts,
  serializeDrafts,
} from "./draft-entries"

const NOW = 1_800_000_000_000

test("drafts survive a round trip", () => {
  const entries: DraftEntries = new Map([
    ["bot:1:2", { text: "hello", savedAt: NOW - 1000 }],
    ["room:3", { text: "there", savedAt: NOW }],
  ])

  expect(parseDrafts(serializeDrafts(entries, NOW), NOW)).toEqual(entries)
})

test("unreadable or foreign storage gives no drafts", () => {
  expect(parseDrafts(null, NOW).size).toBe(0)
  expect(parseDrafts("{not json", NOW).size).toBe(0)
  expect(parseDrafts(JSON.stringify({ v: 2, drafts: {} }), NOW).size).toBe(0)
  expect(parseDrafts(JSON.stringify({ v: 1, drafts: { a: { text: 1 } } }), NOW).size).toBe(0)
})

test("expired, empty and oversized drafts are dropped", () => {
  const entries: DraftEntries = new Map([
    ["old", { text: "stale", savedAt: NOW - DRAFT_TTL_MS }],
    ["recent", { text: "fresh", savedAt: NOW - DRAFT_TTL_MS + 1 }],
    ["empty", { text: "", savedAt: NOW }],
    ["huge", { text: "x".repeat(MAX_STORED_DRAFT_CHARS + 1), savedAt: NOW }],
    ["max", { text: "x".repeat(MAX_STORED_DRAFT_CHARS), savedAt: NOW }],
  ])

  expect([...pruneDrafts(entries, NOW).keys()].toSorted()).toEqual(["max", "recent"])
})

test("expiry also applies to drafts read back from storage", () => {
  const stored = JSON.stringify({ v: 1, drafts: { a: { text: "hi", savedAt: NOW } } })

  expect(parseDrafts(stored, NOW + DRAFT_TTL_MS).size).toBe(0)
})

test("keeps only the most recently edited drafts", () => {
  const entries: DraftEntries = new Map(
    Array.from({ length: MAX_STORED_DRAFTS + 5 }, (_, index) => [
      `k${index}`,
      { text: "t", savedAt: NOW - index },
    ]),
  )

  const kept = pruneDrafts(entries, NOW)

  expect(kept.size).toBe(MAX_STORED_DRAFTS)
  expect(kept.has("k0")).toBe(true)
  expect(kept.has(`k${MAX_STORED_DRAFTS - 1}`)).toBe(true)
  expect(kept.has(`k${MAX_STORED_DRAFTS}`)).toBe(false)
})

test("nothing worth keeping serializes to null", () => {
  expect(serializeDrafts(new Map(), NOW)).toBeNull()
  expect(serializeDrafts(new Map([["a", { text: "", savedAt: NOW }]]), NOW)).toBeNull()
})
