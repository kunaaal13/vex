import { describe, expect, test } from "bun:test"

import {
  type BrowserProfile,
  mergeProfiles,
  pickSites,
  restoreStorageScript,
  type SavedCookie,
  siteOf,
  siteOfUrl,
  sitesIn,
  tidyProfile,
} from "./browser-profile"

const cookie = (name: string, domain: string, extra: Partial<SavedCookie> = {}): SavedCookie => ({
  name,
  value: `${name}-value`,
  domain,
  path: "/",
  expires: -1,
  httpOnly: true,
  secure: true,
  ...extra,
})

describe("siteOf", () => {
  test("keeps the registrable domain", () => {
    expect(siteOf(".mail.google.com")).toBe("google.com")
    expect(siteOf("linear.app")).toBe("linear.app")
    expect(siteOf("App.Example.CO.UK")).toBe("example.co.uk")
    expect(siteOf("127.0.0.1")).toBe("127.0.0.1")
  })

  test("reads http(s) URLs only", () => {
    expect(siteOfUrl("https://accounts.google.com/signin")).toBe("google.com")
    expect(siteOfUrl("about:blank")).toBeNull()
    expect(siteOfUrl("not a url")).toBeNull()
  })
})

describe("profiles", () => {
  const profile: BrowserProfile = {
    cookies: [cookie("SID", ".google.com"), cookie("session", "linear.app")],
    storage: {
      "https://linear.app": { token: "abc" },
      "https://tracker.example.com": { id: "1" },
    },
  }

  test("lists and picks sites", () => {
    expect(sitesIn(profile)).toEqual(["example.com", "google.com", "linear.app"])
    expect(pickSites(profile, new Set(["linear.app"]))).toEqual({
      cookies: [cookie("session", "linear.app")],
      storage: { "https://linear.app": { token: "abc" } },
    })
  })

  test("later profiles win", () => {
    const merged = mergeProfiles(profile, {
      cookies: [cookie("SID", ".google.com", { value: "new" })],
      storage: { "https://linear.app": { theme: "dark" } },
    })

    expect(merged.cookies.find((c) => c.name === "SID")?.value).toBe("new")
    expect(merged.cookies).toHaveLength(2)
    expect(merged.storage["https://linear.app"]).toEqual({ token: "abc", theme: "dark" })
  })

  test("drops expired cookies but keeps session ones", () => {
    const now = 2_000_000_000_000

    const tidy = tidyProfile(
      {
        cookies: [
          cookie("old", "a.com", { expires: now / 1000 - 1 }),
          cookie("live", "a.com", { expires: now / 1000 + 60 }),
          cookie("session", "a.com"),
        ],
        storage: {},
      },
      now,
    )

    expect(tidy.cookies.map((c) => c.name)).toEqual(["live", "session"])
  })

  test("the restore script only fills the page's own origin, once per tab", () => {
    const script = restoreStorageScript({ "https://linear.app": { token: "abc" } })

    expect(script).toContain('"https://linear.app":{"token":"abc"}')
    expect(script).toContain("[location.origin]")
    expect(script).toContain("__kriyabotRestored")
  })
})
