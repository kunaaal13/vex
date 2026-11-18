import type { SQLQueryBindings } from "bun:sqlite"
import { expect, test } from "bun:test"

import { BrowserProfile } from "@vex/core/browser/browser-profile"
import { isArrayBuffer } from "@vex/core/utils/guards"
import { ApiKeyRow, BrowserSiteRow, USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { openWithAny } from "@vex/server/vault/sealing"
import { z } from "zod"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { HubBrowser } from "./browser"
import { HubCredentials, type HubCredentialsDependencies } from "./credentials"

function blobStorage() {
  const fixture = sqliteStorage()
  const { storage } = fixture
  // SAFETY: sqliteStorage implements exec with Bun's SQLQueryBindings, including typed arrays.
  const exec = storage.sql.exec.bind(storage.sql) as <T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: SQLQueryBindings[]
  ) => SqlStorageCursor<T>

  // Bun binds typed arrays and returns them for blobs; Cloudflare uses ArrayBuffer on both sides.
  storage.sql.exec = <T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: SqlStorageValue[]
  ): SqlStorageCursor<T> => {
    const cursor = exec<T>(
      query,
      ...bindings.map((value) => (isArrayBuffer(value) ? new Uint8Array(value) : value)),
    )

    for (const row of cursor.toArray()) {
      for (const [key, value] of Object.entries(row)) {
        const blob = z.instanceof(Uint8Array).safeParse(value)

        if (blob.success) {
          Object.assign(row, { [key]: new Uint8Array(blob.data).buffer })
        }
      }
    }

    return cursor
  }

  return fixture
}

/** Agent.sql's caller-supplied row contract, over the test's SQLite storage. */
function hubSql(storage: DurableObjectStorage): HubCredentialsDependencies["sql"] {
  return <T>(parts: TemplateStringsArray, ...values: (string | number | boolean | null)[]): T[] => {
    const rows = storage.sql.exec(parts.join("?"), ...values).toArray()

    // SAFETY: like Agent.sql, the caller's query supplies T; SQLite returns that query's columns.
    return rows as T[]
  }
}

test("credentials and browser sign-ins survive master-key rotation with grants intact", async () => {
  const { storage, close } = blobStorage()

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
      openSite: (site) => browser.openSite(site),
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
      openSite: (site) => rotatedBrowser.openSite(site),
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
  const { storage, close } = blobStorage()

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
  const { storage, close } = blobStorage()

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
      openSite: async () => null,
      refreshModels: () => undefined,
      checkKey: async () => null,
    })

    expect(credentials.customProvider()).toBeNull()
    expect(await credentials.customCredential()).toBeNull()

    const summary = await credentials.setCustomProvider({
      baseUrl: "https://api.example.com/v1",
      model: "some-model",
      key: "sk-test-secret-value",
    })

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
      openSite: async () => null,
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
      openSite: async () => null,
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
