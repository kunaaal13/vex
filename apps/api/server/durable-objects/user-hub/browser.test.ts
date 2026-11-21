import { afterEach, expect, test } from "bun:test"

import { type BrowserProfile, mergeProfiles } from "@vex/core/browser/browser-profile"
import { errorMessage } from "@vex/core/shared/errors"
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

function browserFixture({ storage, close } = sqliteStorage()) {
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

  return (key: CryptoKey, openingKeys = async () => [key], sealingKey = async () => key) =>
    new HubBrowser({ storage, sql, key: sealingKey, openingKeys })
}

function fixtureKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"])
}

function fixtureProfile(site: string, value = "fixture"): BrowserProfile {
  return { cookies: [], storage: { [`https://${site}`]: { marker: value } } }
}

function fixtureCookieProfile(value: string): string {
  const profile: BrowserProfile = {
    cookies: [
      {
        name: "fixture",
        value,
        domain: FIRST_SITE,
        path: "/",
        expires: -1,
        httpOnly: true,
        secure: true,
      },
    ],
    storage: {},
  }

  return JSON.stringify(profile)
}

test.each(["forget", "roster update", "newer handoff"])(
  "a pending handoff respects a later %s without losing an unaffected site",
  async (change) => {
    const useBrowser = browserFixture()
    const key = await fixtureKey()
    const sealing = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    let holdNextSeal = false
    const browser = useBrowser(
      key,
      async () => [key],
      async () => {
        if (holdNextSeal) {
          holdNextSeal = false
          sealing.resolve()
          await resume.promise
        }

        return key
      },
    )
    const initial = fixtureProfile(FIRST_SITE, "initial fixture")
    const capturedFirst = fixtureProfile(FIRST_SITE, "first captured fixture")
    const capturedSecond = fixtureProfile(SECOND_SITE, "second captured fixture")
    const newer = fixtureProfile(SECOND_SITE, "newer captured fixture")

    await browser.saveBrowserSites({
      botId: OTHER_BOT_ID,
      sites: [FIRST_SITE],
      profile: JSON.stringify(initial),
    })
    browser.setBrowserSiteBots({ site: FIRST_SITE, botIds: [BOT_ID, OTHER_BOT_ID] })
    holdNextSeal = true

    const delayed = browser.saveBrowserSites({
      botId: BOT_ID,
      sites: [FIRST_SITE, FIRST_SITE, SECOND_SITE],
      profile: JSON.stringify(mergeProfiles(capturedFirst, capturedSecond)),
    })

    try {
      await sealing.promise

      if (change === "forget") browser.forgetBrowserSite({ site: FIRST_SITE })

      if (change === "roster update") {
        browser.setBrowserSiteBots({ site: FIRST_SITE, botIds: [OTHER_BOT_ID] })
      }

      if (change === "newer handoff") {
        expect(
          await browser.saveBrowserSites({
            botId: OTHER_BOT_ID,
            sites: [FIRST_SITE, SECOND_SITE],
            profile: JSON.stringify(newer),
          }),
        ).toEqual([SECOND_SITE])
      }
    } finally {
      resume.resolve()
    }

    if (change === "newer handoff") {
      expect(await delayed).toEqual([FIRST_SITE])
      expect(await browser.openSite(FIRST_SITE)).toEqual(capturedFirst)
      expect(await browser.openSite(SECOND_SITE)).toEqual(newer)
      expect(browser.botSites(BOT_ID)).toEqual([FIRST_SITE])

      return
    }

    expect(await delayed).toEqual([SECOND_SITE])
    expect(await browser.openSite(FIRST_SITE)).toEqual(change === "forget" ? null : initial)
    expect(await browser.openSite(SECOND_SITE)).toEqual(capturedSecond)
    expect(browser.botSites(BOT_ID)).toEqual([SECOND_SITE])
    expect(browser.botSites(OTHER_BOT_ID)).toEqual(change === "forget" ? [] : [FIRST_SITE])
  },
)

test("a handoff does not save a site or grant access after its bot is deleted", async () => {
  const fixture = sqliteStorage()
  const useBrowser = browserFixture(fixture)
  const key = await fixtureKey()
  const sealing = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const browser = useBrowser(
    key,
    async () => [key],
    async () => {
      sealing.resolve()
      await resume.promise

      return key
    },
  )
  const saving = browser.saveBrowserSites({
    botId: BOT_ID,
    sites: [FIRST_SITE],
    profile: JSON.stringify(fixtureProfile(FIRST_SITE)),
  })

  try {
    await sealing.promise
    fixture.storage.sql.exec("DELETE FROM bots WHERE id = ?", BOT_ID)
  } finally {
    resume.resolve()
  }

  expect(await saving).toEqual([])
  expect(browser.listBrowserSites()).toEqual([])
  expect(browser.botSites(BOT_ID)).toEqual([])
})

test("a handoff rolls back the sign-in when its grant cannot be written", async () => {
  const fixture = sqliteStorage()
  const useBrowser = browserFixture(fixture)
  const browser = useBrowser(await fixtureKey())

  fixture.storage.sql.exec(
    `CREATE TRIGGER reject_fixture_grant BEFORE INSERT ON bot_browser_sites
     BEGIN SELECT RAISE(ABORT, 'Fixture grant write failed'); END`,
  )

  const saving = browser.saveBrowserSites({
    botId: BOT_ID,
    sites: [FIRST_SITE],
    profile: JSON.stringify(fixtureProfile(FIRST_SITE)),
  })

  const result = await saving.catch((cause: unknown) => errorMessage(cause, "Unexpected failure"))

  expect(result).toBe("Fixture grant write failed")
  expect(browser.listBrowserSites()).toEqual([])
  expect(browser.botSites(BOT_ID)).toEqual([])
})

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

test("refresh updates a granted site without changing who saved it", async () => {
  const useBrowser = browserFixture()
  const browser = useBrowser(await fixtureKey())
  const original = fixtureCookieProfile("initial fixture")
  const updated = fixtureCookieProfile("closing fixture")

  await browser.saveBrowserSites({ botId: OTHER_BOT_ID, sites: [FIRST_SITE], profile: original })
  browser.setBrowserSiteBots({ site: FIRST_SITE, botIds: [BOT_ID, OTHER_BOT_ID] })

  const [before] = browser.listBrowserSites()

  await browser.refreshBrowserSites({
    botId: BOT_ID,
    profile: JSON.stringify(fixtureProfile(FIRST_SITE)),
  })
  expect(await browser.browserProfile({ botId: OTHER_BOT_ID })).toBe(original)

  await browser.refreshBrowserSites({ botId: BOT_ID, profile: updated })

  expect(await browser.browserProfile({ botId: OTHER_BOT_ID })).toBe(updated)
  expect(browser.listBrowserSites()[0]).toMatchObject({
    savedByBotId: OTHER_BOT_ID,
    savedAt: before?.savedAt,
  })
})

test.each(["revoked", "replaced"])(
  "a refresh leaves the saved profile unchanged when its grant or row is %s during sealing",
  async (change) => {
    const useBrowser = browserFixture()
    const key = await fixtureKey()
    const writer = useBrowser(key)
    const sealing = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const refresher = useBrowser(
      key,
      async () => [key],
      async () => {
        sealing.resolve()
        await resume.promise

        return key
      },
    )
    const original = fixtureCookieProfile("initial fixture")
    const replacement = fixtureCookieProfile("newly saved fixture")

    await writer.saveBrowserSites({ botId: OTHER_BOT_ID, sites: [FIRST_SITE], profile: original })
    writer.setBrowserSiteBots({ site: FIRST_SITE, botIds: [BOT_ID, OTHER_BOT_ID] })

    const refreshing = refresher.refreshBrowserSites({
      botId: BOT_ID,
      profile: fixtureCookieProfile("closing fixture"),
    })

    try {
      await sealing.promise

      if (change === "revoked") {
        writer.setBrowserSiteBots({ site: FIRST_SITE, botIds: [OTHER_BOT_ID] })
      } else {
        await writer.saveBrowserSites({
          botId: OTHER_BOT_ID,
          sites: [FIRST_SITE],
          profile: replacement,
        })
      }
    } finally {
      resume.resolve()
    }

    await refreshing

    expect(await writer.browserProfile({ botId: OTHER_BOT_ID })).toBe(
      change === "revoked" ? original : replacement,
    )
  },
)
