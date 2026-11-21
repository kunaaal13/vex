import { afterEach, expect, test } from "bun:test"

import { isObject } from "@vex/core/utils/guards"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { SealedMcpOAuthProvider } from "./oauth-provider"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** Durable Object storage whose key-value half is an in-memory map the test can read. */
function storageWith(entries: Map<string, unknown>) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)

  return Object.assign(storage, {
    get: async (key: string) => entries.get(key),
    put: async (key: string, value: unknown) => {
      entries.set(key, value)
    },
    delete: async (key: string) => entries.delete(key),
  })
}

test("a token an older hub stored in the clear is sealed when it is read", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const entries = new Map<string, unknown>()
  const provider = new SealedMcpOAuthProvider(
    storageWith(entries),
    "vex",
    "https://vex.test/callback",
    { keys: async () => [key] },
  )

  provider.serverId = "server_1"
  provider.clientId = "client_1"

  const tokenKey = "/vex/server_1/client_1/token"
  const legacy = { access_token: "at_legacy", token_type: "Bearer", refresh_token: "rt_legacy" }

  entries.set(tokenKey, legacy)

  expect(await provider.tokens()).toEqual(legacy)

  const stored = entries.get(tokenKey)

  expect(isObject(stored) && stored.sealed).toBe(1)
  expect(JSON.stringify(stored)).not.toContain("at_legacy")
  expect(await provider.tokens()).toEqual(legacy)
})
