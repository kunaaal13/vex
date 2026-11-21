import { expect, test } from "bun:test"

import {
  COMPOSIO_API_BASE,
  connectLinkRequest,
  isComposioMcpUrl,
  parseConnectLink,
  parseSession,
  parseSessionToolkitsPage,
  sessionRequest,
  sessionToolkitsRequest,
} from "./composio"

test("a session is created for the app's user id, with MCP turned on", () => {
  expect(sessionRequest("user_01J9F4M2K8")).toEqual({
    method: "POST",
    url: "https://backend.composio.dev/api/v3.1/tool_router/session",
    body: JSON.stringify({
      user_id: "user_01J9F4M2K8",
      workbench: { enable: false },
      instant: false,
    }),
  })
})

test("a session's toolkits are one page at a time, with the connection filter when asked", () => {
  expect(sessionToolkitsRequest("trs_1a2b")).toEqual({
    method: "GET",
    url: `${COMPOSIO_API_BASE}/tool_router/session/trs_1a2b/toolkits?limit=50`,
    body: null,
  })

  expect(sessionToolkitsRequest("trs_1a2b", { cursor: "c1", limit: 10, search: "mail" }).url).toBe(
    `${COMPOSIO_API_BASE}/tool_router/session/trs_1a2b/toolkits?limit=10&cursor=c1&search=mail`,
  )

  expect(sessionToolkitsRequest("trs_1a2b", { connected: true }).url).toContain("is_connected=true")
})

test("a session id can never rewrite the path it is put in", () => {
  expect(sessionToolkitsRequest("../../toolkits").url).toContain(
    "/tool_router/session/..%2F..%2Ftoolkits/toolkits",
  )
})

test("a connect link names the toolkit and where the person comes back to", () => {
  expect(connectLinkRequest("trs_1a2b", "gmail", "https://app.tryvex.cc/settings/plugins")).toEqual(
    {
      method: "POST",
      url: `${COMPOSIO_API_BASE}/tool_router/session/trs_1a2b/link`,
      body: JSON.stringify({
        toolkit: "gmail",
        callback_url: "https://app.tryvex.cc/settings/plugins",
      }),
    },
  )
})

test("an MCP endpoint is accepted only on Composio's own https origin", () => {
  expect(isComposioMcpUrl("https://backend.composio.dev/api/v3.1/tool_router/mcp/trs_1a2b")).toBe(
    true,
  )
  expect(isComposioMcpUrl("http://backend.composio.dev/mcp")).toBe(false)
  expect(isComposioMcpUrl("https://mcp.evil.example/trs_1a2b")).toBe(false)
  // A userinfo trick puts the real host after the `@`, so the origin check rejects it.
  expect(isComposioMcpUrl("https://backend.composio.dev@evil.example/mcp")).toBe(false)
  expect(isComposioMcpUrl("not a url")).toBe(false)
})

test("a session parses to its id and MCP endpoint, and drops what Composio adds later", () => {
  const session = parseSession({
    session_id: "trs_1a2b3c4d5e6f",
    mcp: { type: "http", url: "https://backend.composio.dev/api/v3.1/tool_router/mcp/trs_1a2b" },
    tools: [{ name: "COMPOSIO_SEARCH_TOOLS" }],
  })

  expect(session.session_id).toBe("trs_1a2b3c4d5e6f")
  expect(session.mcp.url).toContain("/mcp/trs_1a2b")
})

test("a session without its MCP endpoint is refused rather than half-read", () => {
  expect(() => parseSession({ session_id: "trs_1" })).toThrow()
  expect(() =>
    parseSession({ session_id: "trs_1", mcp: { type: "sse", url: "https://x.test" } }),
  ).toThrow()
  expect(() => parseSession({ mcp: { type: "http", url: "https://x.test" } })).toThrow()
})

test("a connect link keeps the redirect the person is sent to", () => {
  const link = parseConnectLink({
    link_token: "lk_abc123",
    redirect_url: "https://connect.composio.dev/link/lk_abc123",
    connected_account_id: "ca_abc123",
    experimental: { account_type: "PRIVATE" },
  })

  expect(link.redirect_url).toBe("https://connect.composio.dev/link/lk_abc123")
  expect(link.connected_account_id).toBe("ca_abc123")
  expect(() => parseConnectLink({ link_token: "lk_1" })).toThrow()
})

/** A Connect Link that sends the user back to `redirect_url`. */
const linkTo = (redirect_url: string) =>
  parseConnectLink({ link_token: "lk_1", redirect_url, connected_account_id: "ca_1" })

test("a connect link to anywhere but Composio's own https hosts is refused", () => {
  for (const refused of [
    "javascript:alert(document.cookie)",
    "file:///etc/passwd",
    "http://connect.composio.dev/link/lk_1",
    "https://evil.example/link/lk_1",
    "https://composio.dev.evil.example/link/lk_1",
    "https://composio.dev@evil.example/link/lk_1",
  ]) {
    expect(() => linkTo(refused)).toThrow()
  }

  expect(linkTo("https://composio.dev/link/lk_1").redirect_url).toBe(
    "https://composio.dev/link/lk_1",
  )
})

test("a session toolkit page keeps the account state the row reads", () => {
  const page = parseSessionToolkitsPage({
    items: [
      {
        name: "Gmail",
        slug: "gmail",
        enabled: true,
        is_no_auth: false,
        composio_managed_auth_schemes: ["OAUTH2"],
        meta: { logo: "https://logos.composio.dev/api/gmail", description: "Mail" },
        connected_account: {
          id: "ca_1",
          user_id: "user_01J9F4M2K8",
          status: "ACTIVE",
          created_at: "2026-11-19T10:00:00Z",
          auth_config: { id: "ac_1", auth_scheme: "OAUTH2", is_composio_managed: true },
        },
      },
      { name: "Airtable", slug: "airtable", enabled: true, connected_account: null },
    ],
    next_cursor: null,
    total_pages: 1,
    current_page: 1,
    total_items: 2,
  })

  expect(page.items.map((item) => item.slug)).toEqual(["gmail", "airtable"])
  expect(page.items[0]?.connected_account?.status).toBe("ACTIVE")
  expect(page.items[1]?.connected_account).toBeNull()
})
