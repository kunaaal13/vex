import { expect, test } from "bun:test"

import { errorMessage } from "@vex/core/utils/errors"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import {
  ComposioClient,
  ComposioRefused,
  type ComposioTransport,
} from "@vex/server/plugins/composio"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"
import { z } from "zod"

import { COMPOSIO_SERVER_NAME, type HubMcpServer, type HubPluginsSql, HubPlugins } from "./plugins"

const ORIGIN = "https://app.tryvex.cc"
const SESSION_ID = "trs_1a2b3c4d5e6f"
const MCP_URL = `https://backend.composio.dev/api/v3.1/tool_router/mcp/${SESSION_ID}`
const FIXTURE_USER = "user_fixture"

/** Rows the fake stored, read back as the query's row type. */
function asRows<Row>(rows: Record<string, unknown>[]): Row[] {
  // SAFETY: the fake stores exactly the columns each statement in this file selects.
  return rows as Row[]
}

/** A hub's SQLite, in memory: statements are recorded and the reads this workflow makes answer. */
function fakeSql(seed: {
  sessions?: Record<string, unknown>[]
  links?: Record<string, unknown>[]
}) {
  const statements: string[] = []
  const sessions = [...(seed.sessions ?? [])]
  const links = [...(seed.links ?? [])]

  const sql: HubPluginsSql = <Row extends Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => {
    const text = strings.join("?")
    const args = values.map(String)

    statements.push(text)

    if (text.includes("FROM composio_sessions")) return asRows<Row>(sessions)

    if (text.includes("FROM composio_links")) return asRows<Row>(links)

    if (text.includes("INSERT INTO composio_sessions")) {
      sessions.push({ session_id: args[1], mcp_url: args[2], server_id: null })

      return asRows<Row>([])
    }

    if (text.includes("UPDATE composio_sessions SET server_id")) {
      if (sessions[0]) sessions[0] = { ...sessions[0], server_id: args[0] }

      return asRows<Row>([])
    }

    if (text.includes("INSERT INTO composio_links")) {
      links.push({ toolkit: args[0], connected_account_id: args[1], created_at: Number(args[2]) })

      return asRows<Row>([])
    }

    return asRows<Row>([])
  }

  return { sql, statements, links }
}

/** A transport answering each call in order, and recording what it was asked. */
function wire(answers: { status?: number; body: unknown }[]) {
  const requests: Request[] = []

  const send: ComposioTransport = async (request) => {
    requests.push(request)

    const next = answers.shift()

    if (!next) throw new Error("the test ran out of answers")

    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "content-type": "application/json" },
    })
  }

  return { requests, send }
}

/** The agents SDK seam: the servers it was given, keyed by the id it handed back. */
function fakeSdk(seed: Record<string, HubMcpServer> = {}) {
  const servers = { ...seed }
  const transports: Record<string, ComposioClient["fetchMcp"]> = {}

  return {
    transports,
    connectMcpServer: async (id: string, url: string, fetch: ComposioClient["fetchMcp"]) => {
      servers[id] = { name: COMPOSIO_SERVER_NAME, server_url: url, state: "ready" }
      transports[id] = fetch
    },
    removeMcpServer: async (id: string) => {
      delete servers[id]
      delete transports[id]
    },
    getMcpServers: () => ({ servers }),
  }
}

function hub(deps: {
  answers: { status?: number; body: unknown }[]
  seed?: { sessions?: Record<string, unknown>[]; links?: Record<string, unknown>[] }
  /** Servers the SDK already holds, keyed by id. */
  servers?: Record<string, { name: string; server_url: string }>
  configured?: boolean
}) {
  const db = fakeSql(deps.seed ?? {})
  const line = wire(deps.answers)
  const servers = fakeSdk(deps.servers)
  const composio =
    deps.configured === false
      ? null
      : new ComposioClient({ apiKey: "sk_key", transport: line.send })

  return {
    db,
    requests: line.requests,
    sdk: servers,
    plugins: new HubPlugins({
      userId: "user_01J9F4M2K8",
      sql: db.sql,
      composio,
      origin: ORIGIN,
      transaction: (run) => run(),
      connectMcpServer: servers.connectMcpServer,
      removeMcpServer: servers.removeMcpServer,
      getMcpServers: servers.getMcpServers,
    }),
  }
}

function sqlitePlugins(transport: ComposioTransport, seedSession: boolean) {
  const { storage, close } = sqliteStorage()

  applyMigrations(storage, USER_HUB_MIGRATIONS)

  if (seedSession) {
    storage.sql.exec(
      "INSERT INTO composio_sessions (user_id, session_id, mcp_url, server_id, created_at) VALUES (?, ?, ?, 'composio', 0)",
      FIXTURE_USER,
      SESSION_ID,
      MCP_URL,
    )
  }

  const sql: HubPluginsSql = (parts, ...values) => {
    const bindings = values.map((value) => {
      if (value === true) return 1

      if (value === false) return 0

      return value
    })

    return storage.sql.exec(parts.join("?"), ...bindings).toArray()
  }
  const servers = fakeSdk()
  const plugins = new HubPlugins({
    userId: FIXTURE_USER,
    origin: ORIGIN,
    sql,
    composio: new ComposioClient({ apiKey: "fixture-key", transport }),
    transaction: (run) => storage.transactionSync(run),
    connectMcpServer: servers.connectMcpServer,
    removeMcpServer: servers.removeMcpServer,
    getMcpServers: servers.getMcpServers,
  })

  return { plugins, close, storage }
}

const LinkRequest = z.object({ toolkit: z.string(), callback_url: z.string() })

function fixtureLink(id: string): Response {
  return Response.json({
    link_token: `lk_${id}`,
    redirect_url: `https://connect.composio.dev/link/lk_${id}`,
    connected_account_id: `ca_${id}`,
  })
}

test("late Connect answers cannot replace a newer pending account or its return surface", async () => {
  const olderStarted = Promise.withResolvers<void>()
  const olderAnswer = Promise.withResolvers<Response>()
  const otherStarted = Promise.withResolvers<void>()
  const otherAnswer = Promise.withResolvers<Response>()
  const { plugins, close, storage } = sqlitePlugins(async (request) => {
    if (request.method === "GET") {
      return Response.json({ items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null })
    }

    const link = LinkRequest.parse(await request.json())
    const surface = new URL(link.callback_url).searchParams.get("surface")

    if (link.toolkit === "linear") {
      otherStarted.resolve()

      return otherAnswer.promise
    }

    if (surface === "web") {
      olderStarted.resolve()

      return olderAnswer.promise
    }

    if (surface === "desktop") {
      expect(link.callback_url).toBe(`${ORIGIN}/server-connected?plugin=gmail&surface=desktop`)

      return fixtureLink("newer")
    }

    return Response.json({}, { status: 500 })
  }, true)

  try {
    const older = plugins
      .connectLink({ toolkit: "gmail", surface: "web" })
      .catch((cause: unknown) => cause)

    await olderStarted.promise

    const other = plugins
      .connectLink({ toolkit: "linear", surface: "web" })
      .catch((cause: unknown) => cause)

    await otherStarted.promise

    const newer = await plugins.connectLink({ toolkit: "gmail", surface: "desktop" })

    expect(newer).toEqual({
      redirectUrl: "https://connect.composio.dev/link/lk_newer",
      connectedAccountId: "ca_newer",
    })
    otherAnswer.resolve(fixtureLink("other"))
    expect(await other).toMatchObject({ connectedAccountId: "ca_other" })

    const cached = await plugins.rows()

    olderAnswer.resolve(fixtureLink("older"))

    const refusal = await older

    expect(refusal).toBeInstanceOf(ComposioRefused)
    expect(errorMessage(refusal, "Unexpected result")).toBe(
      "A newer sign-in request replaced this one.",
    )
    expect(await plugins.rows()).toBe(cached)

    const failed = await plugins
      .connectLink({ toolkit: "gmail" })
      .catch((cause: unknown) => errorMessage(cause, "Unexpected result"))

    expect(failed).toBe("Composio answered 500.")
    expect(
      storage.sql
        .exec("SELECT toolkit, connected_account_id, surface FROM composio_links ORDER BY toolkit")
        .toArray(),
    ).toEqual([
      { toolkit: "gmail", connected_account_id: "ca_newer", surface: "desktop" },
      { toolkit: "linear", connected_account_id: "ca_other", surface: "web" },
    ])
    expect(plugins.completeLink("gmail", "ca_older")).toBe("web")
    expect(plugins.completeLink("gmail", newer.connectedAccountId)).toBe("desktop")
    expect(plugins.completeLink("linear", "ca_other")).toBe("web")
    expect(storage.sql.exec("SELECT toolkit FROM composio_links").toArray()).toEqual([])
  } finally {
    olderAnswer.resolve(fixtureLink("older"))
    otherAnswer.resolve(fixtureLink("other"))
    close()
  }
})

test("an overtaken Connect waiting for the shared session does not request a vendor link", async () => {
  const starting = Promise.withResolvers<void>()
  const session = Promise.withResolvers<Response>()
  const requests: string[] = []
  const { plugins, close } = sqlitePlugins(async (request) => {
    if (new URL(request.url).pathname.endsWith("/session")) {
      requests.push("session")
      starting.resolve()

      return session.promise
    }

    const link = LinkRequest.parse(await request.json())

    requests.push(link.callback_url)

    return fixtureLink("winner")
  }, false)

  try {
    const earlier = plugins
      .connectLink({ toolkit: "gmail", surface: "web" })
      .catch((cause: unknown) => cause)

    await starting.promise

    const later = plugins.connectLink({ toolkit: "gmail", surface: "desktop" })

    session.resolve(Response.json({ session_id: SESSION_ID, mcp: { type: "http", url: MCP_URL } }))

    expect(await earlier).toBeInstanceOf(ComposioRefused)
    expect(await later).toMatchObject({ connectedAccountId: "ca_winner" })
    expect(requests).toEqual(["session", `${ORIGIN}/server-connected?plugin=gmail&surface=desktop`])
  } finally {
    close()
  }
})

test("without a key there are no plugins, and nothing reaches Composio", async () => {
  const { db, plugins, requests, sdk } = hub({ answers: [], configured: false })

  expect(plugins.configured).toBe(false)
  expect(await plugins.rows()).toEqual([])
  expect(await plugins.attached()).toBeNull()
  expect(db.statements).toEqual([])
  expect(requests).toEqual([])
  expect(Object.keys(sdk.getMcpServers().servers)).toEqual([])
})

test("one session is created for the user and attached with Composio's key", async () => {
  const { db, plugins, requests, sdk } = hub({
    answers: [
      { body: { session_id: SESSION_ID, mcp: { type: "http", url: MCP_URL } } },
      { body: { items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null } },
      { body: {} },
    ],
  })

  await plugins.rows()

  expect(await requests[0]?.json()).toEqual({
    user_id: "user_01J9F4M2K8",
    workbench: { enable: false },
    instant: false,
  })
  expect(db.statements.some((text) => text.includes("INSERT INTO composio_sessions"))).toBe(true)
  expect(sdk.getMcpServers().servers.composio?.server_url).toBe(MCP_URL)
  await sdk.transports.composio?.(MCP_URL)
  expect(requests.at(-1)?.headers.get("x-api-key")).toBe("sk_key")
})

test("a stored session is reused: the next turn makes no session call", async () => {
  const { plugins, requests } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers: [{ body: { items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null } }],
  })

  await plugins.rows()

  expect(requests.length).toBe(1)
  expect(requests[0]?.url).toContain(`/session/${SESSION_ID}/toolkits`)
})

test("a started link is kept, and the row shows the sign-in waiting", async () => {
  const { plugins, db } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers: [
      {
        body: {
          link_token: "lk_1",
          redirect_url: "https://connect.composio.dev/link/lk_1",
          connected_account_id: "ca_1",
        },
      },
      { body: { items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null } },
    ],
  })

  const answer = await plugins.connectLink({ toolkit: "gmail" })
  const rows = await plugins.rows()

  expect(answer.redirectUrl).toBe("https://connect.composio.dev/link/lk_1")
  expect(db.links[0]).toMatchObject({ toolkit: "gmail", connected_account_id: "ca_1" })
  expect(db.links[0]?.created_at).toBeGreaterThan(0)
  expect(rows[0]?.state).toBe("sign-in-started")
})

test("an active account is a connected row, in the section its auth method belongs to", async () => {
  const { plugins } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers: [
      {
        body: {
          items: [
            {
              name: "Gmail",
              slug: "gmail",
              composio_managed_auth_schemes: ["OAUTH2"],
              connected_account: { id: "ca_1", status: "ACTIVE" },
            },
            {
              name: "Airtable",
              slug: "airtable",
              composio_managed_auth_schemes: ["API_KEY"],
              connected_account: null,
            },
          ],
          next_cursor: null,
        },
      },
    ],
  })

  const rows = await plugins.rows()

  expect(rows.map((row) => [row.label, row.group, row.state])).toEqual([
    ["Gmail", "subscription", "connected"],
    ["Airtable", "api-key", "connectable"],
  ])
})

test("a Composio refusal leaves the hub without plugins instead of failing the turn", async () => {
  const refusal = { status: 500, body: { error: { message: "boom" } } }
  const { plugins } = hub({ answers: [refusal, refusal] })

  expect(await plugins.attached()).toBeNull()
  const failure = await plugins.rows().catch((cause: unknown) => String(cause))

  expect(failure).toContain("Composio answered 500")
})

test("the session's server is named by its stored id, never by a name", async () => {
  const attached = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers: [],
  })
  const before = hub({ answers: [] })

  expect(attached.plugins.serverId()).toBe("composio")
  expect(before.plugins.serverId()).toBeNull()
})

test("a row set is served from memory until a sign-in starts", async () => {
  const { plugins, requests } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers: [
      { body: { items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null } },
      {
        body: {
          link_token: "lk_1",
          redirect_url: "https://connect.composio.dev/link/lk_1",
          connected_account_id: "ca_1",
        },
      },
      { body: { items: [{ name: "Gmail", slug: "gmail" }], next_cursor: null } },
    ],
  })

  await plugins.rows()
  await plugins.rows()

  expect(requests.length).toBe(1)

  await plugins.connectLink({ toolkit: "gmail" })
  await plugins.rows()

  expect(requests.length).toBe(3)
})

test("one person cannot start Connect Links without end", async () => {
  const answers = Array.from({ length: 6 }, () => ({
    body: {
      link_token: "lk_1",
      redirect_url: "https://connect.composio.dev/link/lk_1",
      connected_account_id: "ca_1",
    },
  }))
  const { plugins, requests } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
    },
    answers,
  })

  for (let attempt = 0; attempt < 5; attempt += 1) await plugins.connectLink({ toolkit: "gmail" })

  await plugins.connectLink({ toolkit: "gmail" }).then(
    () => {
      throw new Error("the sixth link should not have been requested")
    },
    (cause: unknown) => expect(errorMessage(cause, "no error")).toContain("Too many sign-ins"),
  )

  expect(requests.length).toBe(5)
})

test("an abandoned sign-in stops saying so once its attempt is old", async () => {
  const { plugins } = hub({
    seed: {
      sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }],
      links: [
        { toolkit: "gmail", connected_account_id: "ca_1", created_at: Date.now() - 3_600_000 },
      ],
    },
    answers: [
      {
        body: {
          items: [{ name: "Gmail", slug: "gmail", composio_managed_auth_schemes: ["OAUTH2"] }],
          next_cursor: null,
        },
      },
    ],
  })

  const rows = await plugins.rows()

  expect(rows[0]?.state).toBe("connectable")
})

test("a bot's tool listing attaches the session only when that bot already holds it", async () => {
  const session = {
    session_id: SESSION_ID,
    mcp_url: MCP_URL,
    server_id: "composio",
  }
  const idle = hub({ seed: { sessions: [session] }, answers: [] })
  const wanted = hub({ seed: { sessions: [session] }, answers: [] })

  expect(await idle.plugins.attachedFor([])).toBeNull()
  expect(idle.sdk.getMcpServers().servers).toEqual({})

  await wanted.plugins.attachedFor(["composio"])

  expect(Object.keys(wanted.sdk.getMcpServers().servers)).toEqual(["composio"])
  expect(idle.requests).toEqual([])
})

test("a re-attach keeps the id a bot's opt-in stored", async () => {
  const { plugins, db, sdk } = hub({
    answers: [{ body: { session_id: SESSION_ID, mcp: { type: "http", url: MCP_URL } } }],
  })

  await plugins.attached()

  // The SDK keeps the stable id, so the row a bot opted in to still names a server.
  expect(plugins.serverId()).toBe("composio")
  expect(Object.keys(sdk.getMcpServers().servers)).toEqual(["composio"])
  expect(
    db.statements.filter((text) => text.includes("UPDATE composio_sessions SET server_id")).length,
  ).toBe(1)
})

test("a user-added server stays separate even if it names the same endpoint", async () => {
  const { plugins, db } = hub({
    seed: { sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: null }] },
    servers: { "agents-old": { name: "composio", server_url: MCP_URL } },
    answers: [],
  })

  await plugins.attached()

  expect(plugins.serverId()).toBe("composio")
  expect(
    db.statements.some((text) => text.includes("UPDATE composio_sessions SET server_id")),
  ).toBe(true)
})

test("a search is answered by Composio, past the pages a screen reads", async () => {
  const { plugins, requests } = hub({
    seed: { sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }] },
    answers: [
      {
        body: {
          items: [{ name: "Linear", slug: "linear", composio_managed_auth_schemes: ["OAUTH2"] }],
          next_cursor: null,
        },
      },
    ],
  })

  const rows = await plugins.rows("linear")

  expect(new URL(requests[0]?.url ?? "").searchParams.get("search")).toBe("linear")
  expect(rows[0]?.label).toBe("Linear")
})

test("a Connect Link returns to the page that hands the person back to the app", async () => {
  const { plugins, requests } = hub({
    seed: { sessions: [{ session_id: SESSION_ID, mcp_url: MCP_URL, server_id: "composio" }] },
    answers: [
      {
        body: {
          link_token: "lk_1",
          redirect_url: "https://connect.composio.dev/link/lk_1",
          connected_account_id: "ca_1",
        },
      },
    ],
  })

  await plugins.connectLink({ toolkit: "gmail" })

  const body: unknown = JSON.parse(await (requests[0]?.text() ?? "{}"))

  expect(body).toMatchObject({
    callback_url: "https://app.tryvex.cc/server-connected?plugin=gmail",
  })
})
