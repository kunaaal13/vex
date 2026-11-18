import { expect, test } from "bun:test"

import { ApiKeyProvider } from "@vex/core/vault/key-schema"

import { CONNECTIONS, CONNECTION_GROUPS } from "./connections"
import { PRESETS } from "./presets"

test("every preset the Worker can reach is one key row, naming its host", () => {
  for (const preset of PRESETS) {
    const rows = CONNECTIONS.filter((row) => row.id === preset.id)

    if (preset.local) {
      expect(rows).toEqual([])
      continue
    }

    expect(rows.length).toBe(1)
    expect(rows[0]?.kind).toBe("key")
    expect(rows[0]?.group).toBe(preset.group)
    expect(rows[0]?.hint).toContain(new URL(preset.baseUrl).host)
  }
})

test("a row says either how to connect it or why it cannot be", () => {
  for (const row of CONNECTIONS) {
    expect(row.hint.length).toBeGreaterThan(20)

    if (row.kind !== "declared") continue

    // A declared row has no credential to paste and no sign-in to start.
    expect("provider" in row).toBe(false)
    expect("signIn" in row).toBe(false)
  }
})

test("every credential a row offers is one the vault accepts", () => {
  for (const row of CONNECTIONS) {
    if (row.kind === "declared") continue

    expect(ApiKeyProvider.safeParse(row.provider).success).toBe(true)
  }
})

test("a row appears once, under a section, in order", () => {
  const ids = CONNECTIONS.map((row) => row.id)
  const order = CONNECTION_GROUPS.map((group) => group.id)

  expect(new Set(ids).size).toBe(ids.length)
  expect(new Set(CONNECTIONS.map((row) => row.group))).not.toContain("custom")

  for (const [index, row] of CONNECTIONS.entries()) {
    const next = CONNECTIONS[index + 1]

    expect(order).toContain(row.group)

    if (!next) continue

    const rank = order.indexOf(row.group) - order.indexOf(next.group)

    expect(rank === 0 ? row.label.localeCompare(next.label) <= 0 : rank < 0).toBe(true)
  }
})

test("the rows nothing can connect yet are named, not left out", () => {
  const declared = CONNECTIONS.filter((row) => row.kind === "declared").map((row) => row.label)

  expect(declared).toEqual([
    "GitHub Copilot",
    "SuperGrok",
    "Amazon Bedrock",
    "Cloudflare AI Gateway",
    "Neon AI Gateway",
    "Ramp Router",
  ])
})

test("a subscription is a plan signed in through its own account, not a key row", () => {
  const subscriptions = CONNECTIONS.filter((row) => row.group === "subscription")

  expect(subscriptions.map((row) => row.label)).toEqual([
    "Claude",
    "Codex",
    "GitHub Copilot",
    "SuperGrok",
  ])

  for (const row of subscriptions) {
    if (row.kind === "key") throw new Error(`${row.label} is a key, not a subscription`)
  }
})
