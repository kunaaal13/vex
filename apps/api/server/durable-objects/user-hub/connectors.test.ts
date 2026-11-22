import { afterEach, expect, mock, test } from "bun:test"

import type { McpToolListing } from "@vex/core/connectors/mcp/catalog"
import { callbackOwnerKey } from "@vex/core/connectors/mcp/oauth-clients"
import type { ToolDef } from "@vex/core/tools/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { seal } from "@vex/server/vault/sealing"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import type { HubConnectorsDependencies } from "./connectors"

/** The hub's OAuth provider is Cloudflare-bound; this file exercises only the connectors state. */
void mock.module("@vex/server/connectors/mcp/oauth-provider", () => ({
  SealedMcpOAuthProvider: class Stub {
    hasStoredTokens() {
      return false
    }
    readonly callbackUrl = ""
  },
}))

const { HubConnectors } = await import("./connectors")

const USER = "user_01J9F4M2K8"
const BOT_ID = 1
const PLUGIN_SERVER_ID = "agents-composio"
const OWN_SERVER_ID = "srv_own_composio"
const MCP_URL = "https://backend.composio.dev/api/v3.1/tool_router/mcp/trs_1a2b3c4d5e6f"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** The hub's SQLite for this file: the bot opt-in rows it writes and reads, and nothing else. */
function fakeSql() {
  const opted = new Map<number, Set<string>>()
  const off = new Map<number, Set<string>>()

  const sql = <Row extends Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Row[] => {
    const text = strings.join("?")
    const args = values.map(String)
    const botId = Number(args[0])

    if (text.includes("INSERT INTO bot_mcp_servers")) {
      const servers = opted.get(botId) ?? new Set<string>()

      servers.add(args[1] ?? "")
      opted.set(botId, servers)

      return []
    }

    if (text.includes("DELETE FROM bot_mcp_servers")) {
      opted.delete(botId)

      return []
    }

    if (text.includes("FROM bot_mcp_servers")) {
      return [...(opted.get(botId) ?? [])].map((server_id) => ({ server_id })) as unknown as Row[]
    }

    if (text.includes("INSERT OR IGNORE INTO bot_mcp_tools_off")) {
      const tools = off.get(botId) ?? new Set<string>()

      tools.add(`${args[1]}/${args[2]}`)
      off.set(botId, tools)

      return []
    }

    if (text.includes("DELETE FROM bot_mcp_tools_off")) {
      const tools = off.get(botId)

      tools?.delete(`${args[1]}/${args[2]}`)

      return []
    }

    if (text.includes("FROM bot_mcp_tools_off")) {
      return [...(off.get(botId) ?? [])].map((key) => {
        const [server_id, tool_name] = key.split("/")

        return { server_id, tool_name }
      }) as unknown as Row[]
    }

    return []
  }

  return sql
}

/**
 * One hub whose plugin session is served by `PLUGIN_SERVER_ID`, beside a server the person added
 * themselves under the same name, plus a bot to give either to.
 */
function hub(
  waitForConnections = async () => {},
  beforeAdd?: (name: string, url: string) => Promise<void>,
) {
  const sql = fakeSql()
  const calls: { serverId: string; name: string; arguments: unknown }[] = []
  const removed: string[] = []

  const servers: Record<string, Record<string, unknown>> = {
    [PLUGIN_SERVER_ID]: {
      name: "composio",
      server_url: MCP_URL,
      state: "ready",
      auth_url: null,
      error: null,
    },
    [OWN_SERVER_ID]: {
      name: "composio",
      server_url: "https://mcp.example.com/mcp",
      state: "ready",
      auth_url: null,
      error: null,
    },
  }
  const tools: McpToolListing[] = [
    {
      serverId: PLUGIN_SERVER_ID,
      name: "GMAIL_SEND_EMAIL",
      description: "Send an email from the person's Gmail account.",
      inputSchema: { type: "object" },
    },
  ]

  const deps = {
    name: USER,
    sql,
    storage: { transactionSync: (run: () => void) => run() },
    env: { VEX_ORIGIN: "https://app.tryvex.cc", OAUTH_KV: { delete: async () => {} } },
    mcp: {
      waitForConnections,
      callTool: async (call: { serverId: string; name: string; arguments: unknown }) => {
        calls.push(call)

        return { content: [{ type: "text", text: "sent" }] }
      },
    },
    addMcpServer: async (name: string, url: string) => {
      await beforeAdd?.(name, url)
      const id = `fixture-${name}`

      servers[id] = { name, server_url: url, state: "ready", auth_url: null, error: null }

      return { id }
    },
    removeMcpServer: async (serverId: string) => {
      removed.push(serverId)
    },
    getMcpServers: () => ({ servers, tools }),
    listSkills: () => [],
    storeInstalledSkill: () => "unused",
    key: async () => {
      throw new Error("not used")
    },
    openingKeys: async () => [],
    pluginServerId: () => PLUGIN_SERVER_ID,
  } as unknown as HubConnectorsDependencies

  return { calls, connectors: new HubConnectors(deps), removed, tools }
}

test("a remote Connect reserves only its own name and releases it after failure", async () => {
  const first = { name: "reports", url: "https://first.fixture.test/mcp" }
  const retry = { ...first, url: "https://retry.fixture.test/mcp" }
  const other = { name: "projects", url: "https://other.fixture.test/mcp" }
  const adding = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const failure = new Error("Fixture registration failed")
  const added: string[] = []
  const { connectors } = hub(undefined, async (_name, url) => {
    added.push(url)

    if (url === first.url) {
      adding.resolve()
      await finish.promise
    }
  })
  const pending = connectors.connectMcpServer(first).catch((cause: unknown) => cause)

  try {
    await adding.promise

    const duplicate = await connectors
      .connectMcpServer(retry)
      .catch((cause: unknown) => errorMessage(cause, "Unexpected error"))

    expect(duplicate).toBe("A server named reports is already connected")
    expect(added).toEqual([first.url])

    const native = await connectors
      .connectMcpServer({ ...first, url: "kriya://gmail" })
      .catch((cause: unknown) => errorMessage(cause, "Unexpected error"))

    expect(native).toContain("Connect Gmail or Google Calendar from Apps")
    expect(await connectors.connectMcpServer(other)).toMatchObject(other)
    expect(added).toEqual([first.url, other.url])

    finish.reject(failure)
    expect(await pending).toBe(failure)
    expect(await connectors.connectMcpServer(retry)).toMatchObject(retry)
    expect(added).toEqual([first.url, other.url, retry.url])
  } finally {
    finish.reject(failure)
    await pending
  }
})

/** A native-only fixture with sealed dummy grant bytes and a dispatch function that never calls out. */
async function nativeHub(
  key: CryptoKey,
  openingKeys: () => Promise<CryptoKey[]>,
  {
    seedKey = key,
    deleteCallbackOwner = async () => {},
  }: { seedKey?: CryptoKey; deleteCallbackOwner?: (key: string) => Promise<void> } = {},
) {
  const serverId = "native-gmail"
  const { storage, close } = sqliteStorage()
  const expiresAt = Date.now() + 60 * 60 * 1000

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)
  const initial = await seal(
    seedKey,
    JSON.stringify({
      accessToken: "dummy-access-token",
      refreshToken: "dummy-refresh-token",
      expiresAt,
      scope: null,
    }),
    `mcp_grants:${serverId}`,
  )

  storage.sql.exec(
    `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at)
      VALUES (?, 'Bot', '', 'orb', 'openai', '', 0)`,
    BOT_ID,
  )
  storage.sql.exec(
    "INSERT INTO native_connectors (id, name, connector, created_at) VALUES (?, 'Gmail', 'gmail', 0)",
    serverId,
  )
  storage.sql.exec(
    "INSERT INTO mcp_grants (server_id, issuer, ciphertext, iv, expires_at) VALUES (?, 'google', ?, ?, ?)",
    serverId,
    initial.ciphertext,
    initial.iv,
    expiresAt,
  )
  const calls: { connector: string; tool: string; token: string }[] = []
  const runNativeTool: NonNullable<HubConnectorsDependencies["runNativeTool"]> = async (
    connector,
    tool,
    _args,
    token,
  ) => {
    calls.push({ connector, tool, token })

    return { text: "fixture result", isError: false }
  }
  const deps = {
    name: USER,
    sql: <Row>(
      strings: TemplateStringsArray,
      ...values: (string | number | boolean | null)[]
    ): Row[] => {
      const bindings = values.map((value) => {
        if (value === true) return 1

        if (value === false) return 0

        return value
      })

      return storage.sql
        .exec<Row & Record<string, SqlStorageValue>>(strings.join("?"), ...bindings)
        .toArray()
    },
    storage,
    env: { VEX_ORIGIN: "https://app.tryvex.cc", OAUTH_KV: { delete: deleteCallbackOwner } },
    mcp: { waitForConnections: async () => {}, callTool: async () => ({ content: [] }) },
    addMcpServer: async () => ({ id: "unused" }),
    removeMcpServer: async () => {},
    getMcpServers: () => ({ servers: {}, tools: [] }),
    listSkills: () => [],
    storeInstalledSkill: () => "unused",
    key: async () => key,
    openingKeys,
    pluginServerId: () => null,
    runNativeTool,
  } as unknown as HubConnectorsDependencies

  const connectors = new HubConnectors(deps)

  connectors.setBotServers({ botId: BOT_ID, serverIds: [serverId] })

  const replaceGrant = () => {
    storage.sql.exec(
      "UPDATE mcp_grants SET ciphertext = ?, iv = ? WHERE server_id = ?",
      new Uint8Array([1, 2, 3]).buffer,
      new Uint8Array(12).buffer,
      serverId,
    )
  }

  return { calls, connectors, replaceGrant, serverId, storage }
}

test("replacing a bot's servers ignores duplicate and unknown IDs without changing tool overrides", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const { connectors, serverId, storage } = await nativeHub(key, async () => [key])
  const otherBot = BOT_ID + 1
  const otherServer = "fixture-other"
  const toolName = "list_messages"

  storage.sql.exec(
    "INSERT INTO bots (id, name, role, engine_id, model, created_at) VALUES (?, 'Other', '', 'openai', '', 0)",
    otherBot,
  )
  storage.sql.exec(
    "INSERT INTO native_connectors (id, name, connector, created_at) VALUES (?, 'Other', 'google-calendar', 0)",
    otherServer,
  )
  connectors.setBotServers({ botId: BOT_ID, serverIds: [serverId, otherServer] })
  connectors.setBotServers({ botId: otherBot, serverIds: [otherServer] })
  connectors.setBotTool({ botId: BOT_ID, serverId, toolName, enabled: false })

  connectors.setBotServers({ botId: BOT_ID, serverIds: [serverId, "unknown", serverId] })

  expect(connectors.serverIdsOf(BOT_ID)).toEqual([serverId])
  expect(connectors.serverIdsOf(otherBot)).toEqual([otherServer])
  expect(connectors.toolsOffOf(BOT_ID)).toEqual([`${serverId}/${toolName}`])
})

test("native dispatch accepts the exact current sealed grant version", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const { calls, connectors } = await nativeHub(key, async () => [key])

  const result = await connectors.callMcpTool(BOT_ID, {
    serverId: "native-gmail",
    toolName: "list_messages",
    argsJson: "{}",
  })

  expect(result.text).toBe("fixture result")
  expect(calls).toEqual([
    { connector: "gmail", tool: "list_messages", token: "dummy-access-token" },
  ])
})

test("a successful old-key reseal carries the newly committed grant version", async () => {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const oldKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const { calls, connectors } = await nativeHub(key, async () => [key, oldKey], { seedKey: oldKey })

  const result = await connectors.callMcpTool(BOT_ID, {
    serverId: "native-gmail",
    toolName: "list_messages",
    argsJson: "{}",
  })

  expect(result.text).toBe("fixture result")
  expect(calls).toEqual([
    { connector: "gmail", tool: "list_messages", token: "dummy-access-token" },
  ])
})

test("a grant replaced while opening fails closed before native dispatch", async () => {
  const opening = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const grantKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])
  const { calls, connectors, replaceGrant } = await nativeHub(grantKey, async () => {
    opening.resolve()
    await resume.promise

    return [grantKey]
  })
  const result = connectors
    .callMcpTool(BOT_ID, {
      serverId: "native-gmail",
      toolName: "list_messages",
      argsJson: "{}",
    })
    .catch((cause: unknown) => errorMessage(cause, "no error"))

  await opening.promise
  replaceGrant()
  resume.resolve()

  expect(await result).toContain("sign-in changed before the tool could start")
  expect(calls).toEqual([])
})

test.each(["KV cleanup", "local delete"] as const)(
  "native disconnect keeps local rows atomic on %s failure",
  async (failure) => {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ])
    const deletes: string[] = []
    const { connectors, serverId, storage } = await nativeHub(key, async () => [key], {
      deleteCallbackOwner: async (ownerKey) => {
        deletes.push(ownerKey)

        throw new Error("Callback cleanup unavailable")
      },
    })
    const other = "fixture-other"

    storage.sql.exec(
      "INSERT INTO native_connectors (id, name, connector, created_at) VALUES (?, 'Other', 'google-calendar', 0)",
      other,
    )
    storage.sql.exec("INSERT INTO mcp_grants (server_id, issuer) VALUES (?, 'google')", other)
    connectors.setBotServers({ botId: BOT_ID, serverIds: [serverId, other] })

    for (const id of [serverId, other]) {
      connectors.setBotTool({
        botId: BOT_ID,
        serverId: id,
        toolName: "fixture_tool",
        enabled: false,
      })
    }

    const counts = (id: string) =>
      storage.sql
        .exec(
          `SELECT (SELECT COUNT(*) FROM native_connectors WHERE id = ?) AS connector,
            (SELECT COUNT(*) FROM mcp_grants WHERE server_id = ?) AS grant_row,
            (SELECT COUNT(*) FROM bot_mcp_servers WHERE server_id = ?) AS opt_in,
            (SELECT COUNT(*) FROM bot_mcp_tools_off WHERE server_id = ?) AS tool_override`,
          id,
          id,
          id,
          id,
        )
        .one()
    const present = { connector: 1, grant_row: 1, opt_in: 1, tool_override: 1 }

    expect(counts(serverId)).toEqual(present)
    expect(counts(other)).toEqual(present)

    if (failure === "local delete") {
      storage.sql.exec(`CREATE TRIGGER fail_tool_delete BEFORE DELETE ON bot_mcp_tools_off
        BEGIN SELECT RAISE(ABORT, 'Local delete unavailable'); END`)
    }

    const message = await connectors
      .disconnectMcpServer({ serverId })
      .catch((cause: unknown) => errorMessage(cause, "Unexpected error"))

    if (failure === "local delete") {
      expect(message).toBe("Local delete unavailable")
      expect(deletes).toEqual([])
      expect(counts(serverId)).toEqual(present)
    } else {
      expect(message).toBe("Callback cleanup unavailable")
      expect(deletes).toEqual([callbackOwnerKey(serverId)])
      expect(counts(serverId)).toEqual({ connector: 0, grant_row: 0, opt_in: 0, tool_override: 0 })
    }

    expect(counts(other)).toEqual(present)
  },
)

test.each(["server", "tool"])(
  "revoking the %s while MCP connects prevents dispatch",
  async (scope) => {
    const ready = Promise.withResolvers<void>()
    const { calls, connectors } = hub(() => ready.promise)
    const toolName = "READ_EXAMPLE"

    connectors.setBotServers({ botId: BOT_ID, serverIds: [OWN_SERVER_ID] })

    const result = connectors
      .callMcpTool(BOT_ID, {
        serverId: OWN_SERVER_ID,
        toolName,
        argsJson: "{}",
      })
      .catch((cause: unknown) => errorMessage(cause, "no error"))

    if (scope === "server") connectors.setBotServers({ botId: BOT_ID, serverIds: [] })
    else connectors.setBotTool({ botId: BOT_ID, serverId: OWN_SERVER_ID, toolName, enabled: false })

    ready.resolve()

    expect(await result).toContain(scope === "server" ? "not allowed" : "switched off")
    expect(calls).toEqual([])
  },
)

test("the plugin server reaches a bot's opt-in list, and its tools dispatch", async () => {
  const { calls, connectors, tools } = hub()

  const listed = connectors.listMcpServers()

  expect(listed.map((server) => [server.name, server.plugin, server.toolCount])).toEqual([
    ["composio", true, 1],
    ["composio", false, 0],
  ])
  expect(listed[0]?.tools).toEqual([
    { name: "GMAIL_SEND_EMAIL", description: tools[0]?.description ?? "" },
  ])

  connectors.setBotServers({ botId: BOT_ID, serverIds: [PLUGIN_SERVER_ID] })

  expect(connectors.serverIdsOf(BOT_ID)).toEqual([PLUGIN_SERVER_ID])

  const defs = JSON.parse(await connectors.toolsForBot(BOT_ID)) as ToolDef[]

  expect(defs.map((def) => [def.name, def.origin])).toEqual([
    [
      "composio__GMAIL_SEND_EMAIL",
      { kind: "mcp", serverId: PLUGIN_SERVER_ID, toolName: "GMAIL_SEND_EMAIL" },
    ],
  ])

  const result = await connectors.callMcpTool(BOT_ID, {
    serverId: PLUGIN_SERVER_ID,
    toolName: "GMAIL_SEND_EMAIL",
    argsJson: JSON.stringify({ to: "bob@example.com" }),
  })

  expect(result.text).toBe("sent")
  expect(calls).toEqual([
    {
      serverId: PLUGIN_SERVER_ID,
      name: "GMAIL_SEND_EMAIL",
      arguments: { to: "bob@example.com" },
    },
  ])
})

test("a bot without the opt-in gets no plugin tool, and cannot call one", async () => {
  const { calls, connectors } = hub()

  expect(await connectors.toolsForBot(BOT_ID)).toBe("[]")

  const refusal = await connectors
    .callMcpTool(BOT_ID, {
      serverId: PLUGIN_SERVER_ID,
      toolName: "GMAIL_SEND_EMAIL",
      argsJson: "{}",
    })
    .catch((cause: unknown) => errorMessage(cause, "no error"))

  expect(refusal).toContain("This bot is not allowed to use that server")
  expect(calls).toEqual([])
})

test("the plugin server cannot be disconnected out from under a bot's opt-in", async () => {
  const { connectors, removed } = hub()

  connectors.setBotServers({ botId: BOT_ID, serverIds: [PLUGIN_SERVER_ID] })

  const refusal = await connectors
    .disconnectMcpServer({ serverId: PLUGIN_SERVER_ID })
    .catch((cause: unknown) => errorMessage(cause, "no error"))

  expect(refusal).toContain("Plugins are managed by their own sign-in")
  expect(connectors.serverIdsOf(BOT_ID)).toEqual([PLUGIN_SERVER_ID])
  expect(removed).toEqual([])
})

test("a server the person named composio themselves stays visible and disconnectable", async () => {
  const { connectors, removed } = hub()

  await connectors.disconnectMcpServer({ serverId: OWN_SERVER_ID })

  expect(removed).toEqual([OWN_SERVER_ID])
  expect(connectors.listMcpServers().map((server) => [server.id, server.plugin])).toEqual([
    [PLUGIN_SERVER_ID, true],
    [OWN_SERVER_ID, false],
  ])
})
