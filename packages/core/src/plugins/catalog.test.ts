import { expect, test } from "bun:test"

import { CONNECTION_GROUPS } from "../engines/connections"
import { type PluginToolkit, pluginGroupOf, pluginRowOf, pluginSections } from "./catalog"

/** A toolkit as the session reports it, with every field a row reads. */
function toolkit(overrides: Partial<PluginToolkit> = {}): PluginToolkit {
  return {
    id: "gmail",
    name: "Gmail",
    app: "Gmail",
    description: "Read and send mail",
    logo: "https://logos.composio.dev/api/gmail",
    authSchemes: ["OAUTH2"],
    noAuth: false,
    enabled: true,
    connected: false,
    pending: false,
    ...overrides,
  }
}

test("an app you sign in to lands with the sign-ins, and a key app with the API keys", () => {
  expect(pluginGroupOf(["OAUTH2"])).toBe("subscription")
  expect(pluginGroupOf(["DCR_OAUTH"])).toBe("subscription")
  expect(pluginGroupOf(["API_KEY"])).toBe("api-key")
  expect(pluginGroupOf(["BEARER_TOKEN", "OAUTH2"])).toBe("subscription")
  expect(pluginGroupOf([])).toBe("api-key")
})

test("a connected account makes a connected row that says where its tools reach", () => {
  const row = pluginRowOf(toolkit({ connected: true }))

  expect(row.state).toBe("connected")
  expect(row.hint).toContain("connected")
  expect(row.hint).toContain("once that bot may use this plugin")
})

test("a link that was started is not shown as connected", () => {
  const row = pluginRowOf(toolkit({ pending: true }))

  expect(row.state).toBe("sign-in-started")
  expect(row.hint).toContain("Finish signing in")
})

test("a connectable app promises only what a Connect Link does", () => {
  const signIn = pluginRowOf(toolkit())
  const keyed = pluginRowOf(toolkit({ id: "stripe", name: "Stripe", authSchemes: ["API_KEY"] }))

  expect(signIn.state).toBe("connectable")
  expect(signIn.hint).toContain("Composio keeps the credential, and Vex never sees it")
  expect(keyed.state).toBe("connectable")
  expect(keyed.hint).toContain("collects the key it asks for")
})

test("an app with no auth method says it cannot be connected yet instead of offering a link", () => {
  const row = pluginRowOf(toolkit({ authSchemes: [] }))

  expect(row.state).toBe("unavailable")
  expect(row.hint).toContain("no link to start")
})

test("an app outside the session says so, and one needing no account says that", () => {
  expect(pluginRowOf(toolkit({ enabled: false })).state).toBe("unavailable")
  expect(pluginRowOf(toolkit({ noAuth: true, authSchemes: [] })).state).toBe("ready")
})

test("a logo is kept only when it is an absolute https URL", () => {
  expect(pluginRowOf(toolkit()).logo).toBe("https://logos.composio.dev/api/gmail")
  expect(pluginRowOf(toolkit({ logo: "http://logos.composio.dev/api/gmail" })).logo).toBeNull()
  expect(pluginRowOf(toolkit({ logo: "/api/gmail" })).logo).toBeNull()
  expect(pluginRowOf(toolkit({ logo: null })).logo).toBeNull()
})

test("every row names an app, a section, and a line long enough to explain itself", () => {
  const rows = [
    pluginRowOf(toolkit()),
    pluginRowOf(toolkit({ id: "slack", name: "Slack", authSchemes: ["API_KEY"] })),
    pluginRowOf(toolkit({ id: "none", name: "None", authSchemes: [] })),
  ]
  const groups = CONNECTION_GROUPS.map((group) => group.id)

  for (const row of rows) {
    expect(groups).toContain(row.group)
    expect(row.label.length).toBeGreaterThan(0)
    expect(row.hint.length).toBeGreaterThan(30)
  }
})

test("sections follow the catalog's order, sort by label, and leave out what is empty", () => {
  const rows = [
    pluginRowOf(toolkit({ id: "zulip", name: "Zulip", authSchemes: ["API_KEY"] })),
    pluginRowOf(toolkit({ id: "slack", name: "Slack" })),
    pluginRowOf(toolkit({ id: "airtable", name: "Airtable", authSchemes: ["API_KEY"] })),
  ]

  const sections = pluginSections(rows)

  expect(sections.map((section) => section.group.id)).toEqual(["subscription", "api-key"])
  expect(sections[0]?.rows.map((row) => row.label)).toEqual(["Slack"])
  expect(sections[1]?.rows.map((row) => row.label)).toEqual(["Airtable", "Zulip"])
})

test("no toolkits is no sections, so the screen keeps its own Custom form", () => {
  expect(pluginSections([])).toEqual([])
})
