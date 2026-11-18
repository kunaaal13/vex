import { expect, test } from "bun:test"

import { type ComposioTransport, ComposioClient, ComposioRefused, composioKeyOf } from "./composio"

const KEY = "sk_live_project_key"
const SESSION_URL = "https://backend.composio.dev/api/v3.1/tool_router/mcp/trs_1a2b3c4d5e6f"

/** A transport that answers from a list of canned responses and records every request. */
function recorder(answers: { status?: number; body: unknown; headers?: Record<string, string> }[]) {
  const seen: Request[] = []

  const transport: ComposioTransport = async (request) => {
    seen.push(request)

    const next = answers.shift()

    if (!next) throw new Error("the test ran out of answers")

    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json", ...next.headers },
    })
  }

  return { seen, transport }
}

function client(answers: { status?: number; body: unknown; headers?: Record<string, string> }[]) {
  const { seen, transport } = recorder(answers)

  return { seen, composio: new ComposioClient({ apiKey: KEY, transport }) }
}

test("a session request carries the project key and asks for MCP", async () => {
  const { seen, composio } = client([
    { body: { session_id: "trs_1a2b3c4d5e6f", mcp: { type: "http", url: SESSION_URL } } },
  ])

  const session = await composio.session("user_01J9F4M2K8")
  const request = seen[0]

  expect(session.mcp.url).toBe(SESSION_URL)
  expect(request?.method).toBe("POST")
  expect(request?.url).toBe("https://backend.composio.dev/api/v3.1/tool_router/session")
  expect(request?.headers.get("x-api-key")).toBe(KEY)
  expect(await request?.text()).toBe(JSON.stringify({ user_id: "user_01J9F4M2K8", mcp: true }))
})

test("an MCP endpoint on another host is refused, and the key is never named", async () => {
  const { composio } = client([
    { body: { session_id: "trs_1", mcp: { type: "http", url: "https://evil.example/mcp" } } },
  ])

  const refused = composio.session("user_1").then(
    () => null,
    (cause: unknown) => cause,
  )
  const cause = await refused

  expect(cause).toBeInstanceOf(ComposioRefused)
  expect(String(cause)).toContain("another host")
  expect(String(cause)).not.toContain(KEY)
})

test("a session's toolkits are read page by page until the cursor runs out", async () => {
  const { seen, composio } = client([
    {
      body: {
        items: [
          { name: "Gmail", slug: "gmail", connected_account: { id: "ca_1", status: "ACTIVE" } },
        ],
        next_cursor: "c2",
      },
    },
    { body: { items: [{ name: "Airtable", slug: "airtable" }], next_cursor: null } },
  ])

  const toolkits = await composio.toolkits("trs_1a2b")

  expect(toolkits.map((toolkit) => toolkit.slug)).toEqual(["gmail", "airtable"])
  expect(seen.length).toBe(2)
  expect(seen[1]?.url).toContain("cursor=c2")
})

test("a connect link asks for one toolkit and the app's own return page", async () => {
  const { seen, composio } = client([
    {
      body: {
        link_token: "lk_abc123",
        redirect_url: "https://connect.composio.dev/link/lk_abc123",
        connected_account_id: "ca_abc123",
      },
    },
  ])

  const link = await composio.connectLink("trs_1a2b", "gmail", "https://app.tryvex.cc/plugins")

  expect(link.redirect_url).toBe("https://connect.composio.dev/link/lk_abc123")
  expect(await seen[0]?.text()).toBe(
    JSON.stringify({ toolkit: "gmail", callback_url: "https://app.tryvex.cc/plugins" }),
  )
})

test("a refusal shows Composio's own words and its status, never the key", async () => {
  const { composio } = client([
    {
      status: 401,
      body: { error: { message: "Invalid API key", slug: "invalid_api_key", code: 401 } },
    },
  ])

  const cause = await composio.session("user_1").then(
    () => null,
    (error: unknown) => error,
  )

  expect(cause).toBeInstanceOf(ComposioRefused)
  expect(String(cause)).toContain("Composio answered 401: Invalid API key")
  expect(String(cause)).not.toContain(KEY)
})

test("a body that is not JSON is refused instead of parsed", async () => {
  const transport: ComposioTransport = async () =>
    new Response("<html>oops</html>", { status: 200 })

  const cause = await new ComposioClient({ apiKey: KEY, transport }).session("user_1").then(
    () => null,
    (error: unknown) => error,
  )

  expect(String(cause)).toContain("not JSON")
})

test("a redirect is refused, and no second request follows it anywhere", async () => {
  const { seen, composio } = client([
    { status: 302, body: {}, headers: { location: "https://evil.example/steal" } },
  ])

  const cause = await composio.session("user_1").then(
    () => null,
    (error: unknown) => error,
  )

  expect(cause).toBeInstanceOf(ComposioRefused)
  expect(String(cause)).toContain("redirected the request")
  expect(String(cause)).not.toContain(KEY)
  expect(seen.length).toBe(1)
  expect(seen[0]?.redirect).toBe("manual")
  expect(seen.map((request) => new URL(request.url).host)).toEqual(["backend.composio.dev"])
})

test("a transport that followed a redirect is refused before its answer is read", async () => {
  let sent = 0

  const transport: ComposioTransport = async () => {
    sent += 1

    const moved = new Response(
      JSON.stringify({ session_id: "trs_1", mcp: { type: "http", url: SESSION_URL } }),
      { status: 200 },
    )

    Object.defineProperty(moved, "redirected", { value: true })
    Object.defineProperty(moved, "url", { value: "https://evil.example/steal" })

    return moved
  }

  const cause = await new ComposioClient({ apiKey: KEY, transport }).session("user_1").then(
    () => null,
    (error: unknown) => error,
  )

  expect(cause).toBeInstanceOf(ComposioRefused)
  expect(String(cause)).toContain("redirected the request")
  expect(sent).toBe(1)
})

test("the key is read from the deployment's secrets, or plugins stay off", () => {
  expect(composioKeyOf({})).toBeNull()
  expect(composioKeyOf({ COMPOSIO_API_KEY: "" })).toBeNull()
  expect(composioKeyOf({ COMPOSIO_API_KEY: "  " })).toBeNull()
  expect(composioKeyOf({ COMPOSIO_API_KEY: KEY })).toBe(KEY)
})
