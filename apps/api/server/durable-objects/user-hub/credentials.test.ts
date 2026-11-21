import { expect, test } from "bun:test"

import { BrowserProfile } from "@vex/core/browser/browser-profile"
import { CUSTOM_ENGINE_ID } from "@vex/core/engines/catalog"
import type { EngineFailureReason } from "@vex/core/engines/status"
import { errorMessage } from "@vex/core/shared/errors"
import { sha256Text } from "@vex/core/utils/hash"
import { engineFailures, noteEngineFailure } from "@vex/server/chat/engine-fallback-store"
import { ApiKeyRow, BrowserSiteRow, USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { openWithAny } from "@vex/server/vault/sealing"
import { z } from "zod"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { HubBrowser } from "./browser"
import { HubCredentials, type HubCredentialsDependencies } from "./credentials"

/** Agent.sql's caller-supplied row contract, over the test's SQLite storage. */
function hubSql(storage: DurableObjectStorage): HubCredentialsDependencies["sql"] {
  return <T>(parts: TemplateStringsArray, ...values: (string | number | boolean | null)[]): T[] => {
    const rows = storage.sql.exec(parts.join("?"), ...values).toArray()

    // SAFETY: like Agent.sql, the caller's query supplies T; SQLite returns that query's columns.
    return rows as T[]
  }
}

const emptyMcpRotation = async () => ({ current: 0, resealed: 0, unverified: 0 })

function recordFailure(
  storage: DurableObjectStorage,
  engineId: string,
  reason: EngineFailureReason = "signin",
) {
  noteEngineFailure(storage, {
    engineId,
    reason,
    model: reason === "provider" ? "fixture-model" : "",
    at: 1,
    until: 2,
  })
}

function failureReasons(storage: DurableObjectStorage, engineId: string): EngineFailureReason[] {
  return engineFailures(storage, 0)
    .filter((failure) => failure.engineId === engineId)
    .map((failure) => failure.reason)
    .toSorted()
}

function holdCredentialOpen(storage: DurableObjectStorage) {
  const opening = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const credentials = new HubCredentials({
    name: "test-user",
    sql: hubSql(storage),
    storage,
    env: { MASTER_KEY: Buffer.alloc(32, 1).toString("base64") },
    verifyMcpTokens: emptyMcpRotation,
    refreshModels: () => {},
    checkKey: async () => null,
  })
  const openingKeys = credentials.openingKeys.bind(credentials)

  credentials.openingKeys = async () => {
    opening.resolve()
    await resume.promise

    return openingKeys()
  }

  return { credentials, opening: opening.promise, resume: resume.resolve }
}

test("credentials and browser sign-ins survive master-key rotation with grants intact", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const sql = hubSql(storage)
    const oldMaster = Buffer.alloc(32, 1).toString("base64")
    const newMaster = Buffer.alloc(32, 2).toString("base64")
    const refreshed: string[] = []
    const credentials = new HubCredentials({
      name: "test-user",
      sql,
      storage,
      env: { MASTER_KEY: oldMaster },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: (engine) => {
        refreshed.push(engine.id)
      },
      checkKey: async () => null,
    })
    const browser = new HubBrowser({
      sql,
      storage,
      key: () => credentials.key(),
      openingKeys: () => credentials.openingKeys(),
    })

    expect(credentials.key()).toBe(credentials.key())
    await credentials.setApiKey({ provider: "openai", key: "sk-test-secret-value" })
    expect(await credentials.getApiKey("openai")).toBe("sk-test-secret-value")
    expect(credentials.listApiKeys()).toEqual([
      { provider: "openai", last4: "alue", addedAt: expect.any(Number) },
    ])
    expect(refreshed).toEqual([])
    await credentials.storeKey("anthropic", "rotation-fixture-key")

    storage.sql.exec(
      "INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at) VALUES (1, 'Bot', '', 'orb-1', 'openai', '', 0)",
    )

    const profile: BrowserProfile = {
      cookies: [
        {
          name: "session",
          value: "cookie-secret",
          domain: ".example.com",
          path: "/",
          expires: Date.now() / 1000 + 3600,
          httpOnly: true,
          secure: true,
        },
      ],
      storage: {},
    }

    expect(
      await browser.saveBrowserSites({
        botId: 1,
        sites: ["example.com"],
        profile: JSON.stringify(profile),
      }),
    ).toEqual(["example.com"])

    const saved = BrowserProfile.parse(
      JSON.parse((await browser.browserProfile({ botId: 1 })) ?? "null"),
    )

    expect(saved.cookies[0]?.value).toBe("cookie-secret")
    expect(await browser.browserProfile({ botId: 2 })).toBeNull()
    browser.setBrowserSiteBots({ site: "example.com", botIds: [1, 2, 1] })
    expect(browser.listBrowserSites()[0]?.botIds).toEqual([1])

    const rotated = new HubCredentials({
      name: "test-user",
      sql,
      storage,
      env: { MASTER_KEY: newMaster, MASTER_KEY_PREVIOUS: oldMaster },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: (engine) => {
        refreshed.push(engine.id)
      },
      checkKey: async () => null,
    })
    const rotatedBrowser = new HubBrowser({
      sql,
      storage,
      key: () => rotated.key(),
      openingKeys: () => rotated.openingKeys(),
    })

    expect(await rotated.getApiKey("anthropic")).toBe("rotation-fixture-key")
    await rotated.resealOld()

    const keyRow = ApiKeyRow.parse(
      storage.sql.exec("SELECT * FROM api_keys WHERE provider = 'openai'").one(),
    )
    const openedKey = await openWithAny([await rotated.key()], keyRow, "api_keys:openai")
    const siteRow = BrowserSiteRow.parse(
      storage.sql.exec("SELECT * FROM browser_sites WHERE site = 'example.com'").one(),
    )
    const openedSite = await openWithAny(
      [await rotated.key()],
      siteRow,
      "browser_sites:example.com",
    )

    expect(openedKey.plaintext).toBe("sk-test-secret-value")
    expect(BrowserProfile.parse(JSON.parse(openedSite.plaintext)).cookies[0]?.value).toBe(
      "cookie-secret",
    )
    expect(rotatedBrowser.listBrowserSites()[0]?.botIds).toEqual([1])

    rotatedBrowser.forgetBrowserSite({ site: "example.com" })
    expect(await rotatedBrowser.browserProfile({ botId: 1 })).toBeNull()
    expect(rotatedBrowser.listBrowserSites()).toEqual([])
    rotated.removeApiKey({ provider: "openai" })
    expect(await rotated.getApiKey("openai")).toBeNull()
  } finally {
    close()
  }
})

test("a key row naming an unknown provider is refused rather than read", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const sql = hubSql(storage)

    storage.sql.exec(
      "INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, ?)",
      "nope",
      new Uint8Array(1).buffer,
      new Uint8Array(12).buffer,
      "alue",
      1,
    )

    expect(() =>
      ApiKeyRow.array().parse(sql`SELECT * FROM api_keys WHERE provider = ${"nope"}`),
    ).toThrow()
  } finally {
    close()
  }
})

test("a custom endpoint keeps its URL and key together, and only that URL", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const sql = hubSql(storage)

    let master = Buffer.alloc(32, 1).toString("base64")

    const credentials = new HubCredentials({
      name: "test-user",
      sql,
      storage,
      env: {
        get MASTER_KEY() {
          return master
        },
      },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => undefined,
      checkKey: async () => null,
    })

    expect(credentials.customProvider()).toBeNull()
    expect(await credentials.customCredential()).toBeNull()

    recordFailure(storage, CUSTOM_ENGINE_ID)
    recordFailure(storage, CUSTOM_ENGINE_ID, "provider")
    recordFailure(storage, "openai")

    const summary = await credentials.setCustomProvider({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      key: "sk-test-secret-value",
    })

    expect(failureReasons(storage, CUSTOM_ENGINE_ID)).toEqual(["provider"])
    expect(failureReasons(storage, "openai")).toEqual(["signin"])
    expect(summary).toEqual({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      last4: "alue",
      addedAt: expect.any(Number),
    })
    expect(credentials.customProvider()?.baseUrl).toBe("https://api.example.com/v1")
    expect(await credentials.customCredential()).toEqual({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      apiKey: "sk-test-secret-value",
    })

    // The sealed row opens only under its own context, so a preset key cannot read it by accident.
    const [row] = sql<{ ciphertext: ArrayBuffer; iv: ArrayBuffer }>`
      SELECT ciphertext, iv FROM custom_provider`
    const sealed = z
      .object({ ciphertext: z.instanceof(ArrayBuffer), iv: z.instanceof(ArrayBuffer) })
      .parse(row)

    const wrongContext = await openWithAny(
      await credentials.openingKeys(),
      sealed,
      "api_keys:openai",
    ).catch((cause: unknown) => cause)

    expect(wrongContext).toBeInstanceOf(Error)

    // A rotation: the old master opens it once, and the read reseals it with the new one.
    const newMaster = Buffer.alloc(32, 2).toString("base64")
    const rotated = new HubCredentials({
      name: "test-user",
      sql,
      storage,
      env: { MASTER_KEY: newMaster, MASTER_KEY_PREVIOUS: master },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => undefined,
      checkKey: async () => null,
    })

    expect(await rotated.customCredential()).toEqual({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      apiKey: "sk-test-secret-value",
    })

    // The previous master is gone: the key still opens, because the read above resealed it.
    const afterRotation = new HubCredentials({
      name: "test-user",
      sql,
      storage,
      env: { MASTER_KEY: newMaster },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => undefined,
      checkKey: async () => null,
    })

    expect((await afterRotation.customCredential())?.apiKey).toBe("sk-test-secret-value")

    credentials.removeCustomProvider()
    expect(await credentials.customCredential()).toBeNull()
  } finally {
    close()
  }
})

test.each(["remove", "replace"])(
  "a delayed explicit custom provider save cannot undo a later %s",
  async (change) => {
    const { storage, close } = sqliteStorage()

    try {
      applyMigrations(storage, USER_HUB_MIGRATIONS)

      const credentials = new HubCredentials({
        name: "test-user",
        sql: hubSql(storage),
        storage,
        env: { MASTER_KEY: Buffer.alloc(32, 1).toString("base64") },
        verifyMcpTokens: emptyMcpRotation,
        refreshModels: () => {},
        checkKey: async () => null,
      })
      const key = await credentials.key()
      const sealing = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()
      let held = false
      const next = { baseUrl: "https://next.test/v1", model: "next-model", key: "next-fixture-key" }
      const seedModels = (model: string) => {
        storage.sql.exec(
          "INSERT INTO model_lists (engine_id, models, fetched_at) VALUES (?, ?, 0)",
          CUSTOM_ENGINE_ID,
          JSON.stringify([model]),
        )
      }
      const modelRows = () =>
        storage.sql
          .exec("SELECT models FROM model_lists WHERE engine_id = ?", CUSTOM_ENGINE_ID)
          .toArray()

      await credentials.setCustomProvider({
        baseUrl: "https://initial.test/v1",
        model: "initial-model",
        key: "initial-fixture-key",
      })
      seedModels("initial-model")

      credentials.key = async () => {
        if (held) return key

        held = true
        sealing.resolve()
        await resume.promise

        return key
      }

      const delayed = credentials
        .setCustomProvider({
          baseUrl: "https://delayed.test/v1",
          model: "delayed-model",
          key: "delayed-fixture-key",
        })
        .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

      try {
        await sealing.promise

        if (change === "remove") credentials.removeCustomProvider()
        else await credentials.setCustomProvider(next)

        expect(modelRows()).toEqual([])

        if (change === "replace") seedModels("next-model")
      } finally {
        resume.resolve()
      }

      expect(await delayed).toBe("A newer custom provider change superseded this save.")
      expect(await credentials.customCredential()).toEqual(
        change === "remove" ? null : { baseUrl: next.baseUrl, model: next.model, apiKey: next.key },
      )
      expect(modelRows()).toEqual(
        change === "remove" ? [] : [{ models: JSON.stringify(["next-model"]) }],
      )
    } finally {
      close()
    }
  },
)

test.each(["remove", "replace", "another provider"])(
  "a pending provider key save respects a later change: %s",
  async (change) => {
    const { storage, close } = sqliteStorage()

    try {
      applyMigrations(storage, USER_HUB_MIGRATIONS)

      const preparing = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()
      const older = "fixture-key-older"
      const newer = "fixture-key-newer"
      const hold = async () => {
        preparing.resolve()
        await resume.promise
      }
      const credentials = new HubCredentials({
        name: "test-user",
        sql: hubSql(storage),
        storage,
        env: { MASTER_KEY: Buffer.alloc(32, 1).toString("base64") },
        verifyMcpTokens: emptyMcpRotation,
        refreshModels: () => {},
        checkKey: async (_provider, key) => {
          if (change !== "replace" && key === older) await hold()

          return null
        },
      })
      const seedModels = (model: string) => {
        storage.sql.exec(
          "INSERT INTO model_lists (engine_id, models, fetched_at) VALUES ('openai', ?, 0)",
          JSON.stringify([model]),
        )
      }
      const modelRows = () =>
        storage.sql.exec("SELECT models FROM model_lists WHERE engine_id = 'openai'").toArray()

      await credentials.storeKey("openai", "initial-fixture-key")
      seedModels("initial-model")

      if (change === "replace") {
        const key = await credentials.key()
        let held = false

        credentials.key = async () => {
          if (held) return key

          held = true
          await hold()

          return key
        }
      }

      const delayed = credentials
        .setApiKey({ provider: "openai", key: older })
        .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

      try {
        await preparing.promise

        if (change === "remove") credentials.removeApiKey({ provider: "openai" })

        if (change === "replace") {
          await credentials.setApiKey({ provider: "openai", key: newer })
          expect(modelRows()).toEqual([])
          seedModels("new-model")
        }

        if (change === "another provider") {
          await credentials.setApiKey({ provider: "anthropic", key: newer })
        }
      } finally {
        resume.resolve()
      }

      if (change === "another provider") {
        expect(await delayed).toMatchObject({ provider: "openai", last4: older.slice(-4) })
        expect(await credentials.getApiKey("openai")).toBe(older)
        expect(await credentials.getApiKey("anthropic")).toBe(newer)
        expect(modelRows()).toEqual([])

        return
      }

      expect(await delayed).toBe("A newer API key change superseded this save.")
      expect(await credentials.getApiKey("openai")).toBe(change === "remove" ? null : newer)
      expect(modelRows()).toEqual(
        change === "remove" ? [] : [{ models: JSON.stringify(["new-model"]) }],
      )
    } finally {
      close()
    }
  },
)

test.each([
  { provider: "openai", cli: "codex", unrelated: ["anthropic", "claude-code"] },
  { provider: "anthropic", cli: "claude-code", unrelated: ["codex", "openai"] },
] as const)(
  "saving the $provider key clears its own sign-in cooldown and both related model lists",
  async ({ provider, cli, unrelated }) => {
    const { storage, close } = sqliteStorage()

    try {
      applyMigrations(storage, USER_HUB_MIGRATIONS)

      const sql = hubSql(storage)
      const refreshed: string[] = []
      const credentials = new HubCredentials({
        name: "test-user",
        sql,
        storage,
        env: { MASTER_KEY: Buffer.alloc(32, 1).toString("base64") },
        verifyMcpTokens: emptyMcpRotation,
        refreshModels: (engine) => refreshed.push(engine.id),
        checkKey: async () => null,
      })
      const seedModels = (ids: readonly string[]) => {
        for (const id of ids)
          sql`INSERT INTO model_lists (engine_id, models, fetched_at)
          VALUES (${id}, '[]', 0)`
      }
      const cached = () =>
        sql<{ engine_id: string }>`SELECT engine_id FROM model_lists ORDER BY engine_id`.map(
          ({ engine_id }) => engine_id,
        )
      const preserved = [...unrelated]

      await credentials.storeKey(provider, "initial-fixture-key")
      seedModels([provider, cli, ...unrelated])
      recordFailure(storage, provider)
      recordFailure(storage, provider, "provider")
      recordFailure(storage, cli)

      await credentials.setApiKey({ provider, key: "replacement-fixture-key" })
      expect(cached()).toEqual(preserved)
      expect(failureReasons(storage, provider)).toEqual(["provider"])
      expect(failureReasons(storage, cli)).toEqual(["signin"])

      seedModels([provider, cli])
      recordFailure(storage, provider)
      credentials.removeApiKey({ provider })
      expect(cached()).toEqual(preserved)
      expect(failureReasons(storage, provider)).toEqual(["provider", "signin"])
      expect(refreshed).toEqual([])
    } finally {
      close()
    }
  },
)

test("a provider key removed while opening is not returned", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const { credentials, opening, resume } = holdCredentialOpen(storage)

    await credentials.storeKey("openai", "fixture-preset-key")

    const reading = credentials.getApiKey("openai")

    await opening

    try {
      credentials.removeApiKey({ provider: "openai" })
    } finally {
      resume()
    }

    expect(await reading).toBeNull()
  } finally {
    close()
  }
})

test("a custom credential replaced while opening is not returned with old or new settings", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const { credentials, opening, resume } = holdCredentialOpen(storage)

    await credentials.setCustomProvider({
      baseUrl: "https://old.test/v1",
      model: "old-model",
      key: "fixture-old-key",
    })

    const reading = credentials.customCredential()

    await opening

    try {
      await credentials.setCustomProvider({
        baseUrl: "https://new.test/v1",
        model: "new-model",
        key: "fixture-new-key",
      })
    } finally {
      resume()
    }

    expect(await reading).toBeNull()
    expect(await credentials.customCredential()).toEqual({
      baseUrl: "https://new.test/v1",
      model: "new-model",
      apiKey: "fixture-new-key",
    })
  } finally {
    close()
  }
})

test("a hosted sign-in can retry a failed save and replay durable acceptance without writing again", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    let failing = true
    let refreshed = 0
    const credentials = new HubCredentials({
      name: "test-user",
      sql: hubSql(storage),
      storage: {
        sql: storage.sql,
        transactionSync: (run) => {
          if (failing) throw new Error("Storage unavailable")

          return storage.transactionSync(run)
        },
      },
      env: { MASTER_KEY: Buffer.alloc(32, 3).toString("base64") },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => {
        refreshed += 1
      },
      checkKey: async () => null,
    })
    const attempt = {
      id: "attempt-1",
      revision: credentials.codexLoginRevision(),
      expiresAt: Date.now() + 60_000,
    }

    recordFailure(storage, "codex")
    recordFailure(storage, "codex", "provider")

    const failed = await credentials
      .acceptCodexLogin(attempt, "synthetic login")
      .catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

    expect(failed).toBe("Storage unavailable")
    expect(await credentials.getApiKey("codex-auth")).toBeNull()
    expect(failureReasons(storage, "codex")).toEqual(["provider", "signin"])

    failing = false
    expect(await credentials.acceptCodexLogin(attempt, "synthetic login")).toBe("done")
    expect(failureReasons(storage, "codex")).toEqual(["provider"])
    recordFailure(storage, "codex")
    expect(await credentials.acceptCodexLogin(attempt, null)).toBe("done")
    expect(await credentials.acceptCodexLogin(attempt, "replayed content")).toBe("done")
    expect(await credentials.getApiKey("codex-auth")).toBe("synthetic login")
    const oldHash = await sha256Text("synthetic login")

    await credentials.resealLogin({ provider: "codex-auth", key: "refreshed login" }, oldHash)
    expect(await credentials.acceptCodexLogin({ ...attempt, expiresAt: 0 }, null)).toBe("done")
    expect(await credentials.getApiKey("codex-auth")).toBe("refreshed login")
    expect(failureReasons(storage, "codex")).toEqual(["provider", "signin"])
    expect(refreshed).toBe(1)
  } finally {
    close()
  }
})

test("a stale hosted sign-in does not replace a newer key or reopen a cleared slot", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    const credentials = new HubCredentials({
      name: "test-user",
      sql: hubSql(storage),
      storage,
      env: { MASTER_KEY: Buffer.alloc(32, 3).toString("base64") },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => {},
      checkKey: async () => null,
    })
    const attempt = {
      id: "attempt-1",
      revision: credentials.codexLoginRevision(),
      expiresAt: Date.now() + 60_000,
    }

    await credentials.setApiKey({ provider: "codex-auth", key: "newer login" })

    expect(await credentials.acceptCodexLogin(attempt, "older login")).toBe("superseded")
    const oldHash = await sha256Text("older login")

    await credentials.resealLogin({ provider: "codex-auth", key: "old refresh" }, oldHash)
    expect(await credentials.getApiKey("codex-auth")).toBe("newer login")
    credentials.removeApiKey({ provider: "codex-auth" })
    await credentials.resealLogin({ provider: "codex-auth", key: "old refresh" }, oldHash)
    expect(await credentials.acceptCodexLogin(attempt, "older login")).toBe("superseded")
    expect(await credentials.getApiKey("codex-auth")).toBeNull()
  } finally {
    close()
  }
})

test("a repeated login refresh acknowledges only the still-current sealed row", async () => {
  const { storage, close } = sqliteStorage()

  try {
    applyMigrations(storage, USER_HUB_MIGRATIONS)
    const credentials = new HubCredentials({
      name: "test-user",
      sql: hubSql(storage),
      storage,
      env: { MASTER_KEY: Buffer.alloc(32, 3).toString("base64") },
      verifyMcpTokens: emptyMcpRotation,
      refreshModels: () => {},
      checkKey: async () => null,
    })
    const login = { provider: "codex-auth" as const, key: "fixture current login" }
    const previous = await sha256Text("fixture prior login")

    await credentials.setApiKey(login)
    expect(await credentials.resealLogin(login, previous)).toBe(true)

    const replay = credentials.resealLogin(login, previous)

    credentials.removeApiKey({ provider: login.provider })
    expect(await replay).toBe(false)
    expect(await credentials.getApiKey(login.provider)).toBeNull()
  } finally {
    close()
  }
})
