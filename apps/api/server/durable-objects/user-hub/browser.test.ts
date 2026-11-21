import { afterEach, expect, test } from "bun:test"

import { type BrowserProfile, mergeProfiles } from "@vex/core/browser/browser-profile"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { HubBrowser, type HubBrowserDependencies } from "./browser"

const BOT_ID = 1
const OTHER_BOT_ID = 2
const FIRST_SITE = "first.test"
const SECOND_SITE = "second.test"
const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function browserFixture() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  for (const id of [BOT_ID, OTHER_BOT_ID]) {
    storage.sql.exec(
      `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at)
        VALUES (?, ?, '', 'orb', 'openai', '', 0)`,
      id,
      `Bot ${id}`,
    )
  }

  const sql: HubBrowserDependencies["sql"] = <Row>(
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
  }

  return (key: CryptoKey, openingKeys = async () => [key]) =>
    new HubBrowser({ storage, sql, key: async () => key, openingKeys })
}

function fixtureKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

function fixtureProfile(site: string, value = "fixture"): BrowserProfile {
  return { cookies: [], storage: { [`https://${site}`]: { marker: value } } }
}

test.each(["revoked", "replaced", "deleted"])(
  "an earlier site's profile is omitted when its grant or sealed row is %s during a later open",
  async (change) => {
    const useBrowser = browserFixture()
    const key = await fixtureKey()
    const writer = useBrowser(key)
    const secondOpening = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    let opens = 0

    const reader = useBrowser(key, async () => {
      if (++opens === 2) {
        secondOpening.resolve()
        await resume.promise
      }

      return [key]
    })

    await writer.saveBrowserSites({
      botId: BOT_ID,
      sites: [FIRST_SITE, SECOND_SITE],
      profile: JSON.stringify(
        mergeProfiles(fixtureProfile(FIRST_SITE), fixtureProfile(SECOND_SITE)),
      ),
    })

    const [first = FIRST_SITE, second = SECOND_SITE] = reader.botSites(BOT_ID)
    const exporting = reader.browserProfile({ botId: BOT_ID })

    try {
      await secondOpening.promise

      if (change === "revoked") writer.setBrowserSiteBots({ site: first, botIds: [OTHER_BOT_ID] })

      if (change === "deleted") writer.forgetBrowserSite({ site: first })

      if (change === "replaced") {
        await writer.saveBrowserSites({
          botId: BOT_ID,
          sites: [first],
          profile: JSON.stringify(fixtureProfile(first, "replacement fixture")),
        })
      }
    } finally {
      resume.resolve()
    }

    expect(await exporting).toBe(JSON.stringify(fixtureProfile(second)))
  },
)

test("an export can use the newly committed sealed version after key rotation", async () => {
  const useBrowser = browserFixture()
  const oldKey = await fixtureKey()
  const newKey = await fixtureKey()
  const profile = JSON.stringify(fixtureProfile(FIRST_SITE))

  await useBrowser(oldKey).saveBrowserSites({ botId: BOT_ID, sites: [FIRST_SITE], profile })

  expect(
    await useBrowser(newKey, async () => [newKey, oldKey]).browserProfile({ botId: BOT_ID }),
  ).toBe(profile)
  expect(await useBrowser(newKey).browserProfile({ botId: BOT_ID })).toBe(profile)
})
