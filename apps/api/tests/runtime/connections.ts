import assert from "node:assert/strict"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import {
  COMPOSIO_CONNECT_URL,
  EXECUTOR_MCP_URL,
  TREG_MCP_URL,
} from "@vex/core/connectors/mcp/directory"
import { McpServerSummary } from "@vex/core/connectors/mcp/schema"
import { EngineLoginStatus } from "@vex/core/engines/login-schema"
import { ModelInfo } from "@vex/core/engines/models-schema"
import { CONNECT_APP, PluginRow } from "@vex/core/plugins/schema"
import type { JsonValue } from "@vex/core/utils/json"
import { ApiKeySummary } from "@vex/core/vault/key-schema"
import { Response } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker, tokenHash } from "./worker-harness"

const USER = "user_connections"
const CUSTOM = "https://api.example.com/v1"
const OLD_KEY = "fixture-custom-old"
const NEW_KEY = "fixture-custom-new"
const ANTHROPIC_FIXTURE_KEY = "fixture-anthropic-api-key"
const GATEWAY_TOKEN = "fixture-cloudflare-gateway-token"
const ACCOUNT = "0123456789abcdef0123456789abcdef"
const GATEWAY = "fixture-gateway"
const GATEWAY_MODEL = "openai/gpt-4.1-mini"
const WEB_PROMPT = "Run the web allowance fixture."
const CONNECT_PROMPT = "Connect Gmail for this fixture."
const PARTIAL_USAGE_PROMPT = "Run the partial usage fixture."
const WEB_QUERY = "fixture public source"
const TREG_CONNECTION_URL = `${TREG_MCP_URL}?client=vex`
const COMPOSIO_CONNECT_ORIGIN = new URL(COMPOSIO_CONNECT_URL).origin
const COMPOSIO_LOGIN_ORIGIN = "https://login.composio.dev"
const PERSONAL_COMPOSIO_TOKEN = "fixture-personal-composio"
const COMPOSIO_CONSUMER_KEY = "ck_fixture_workspace"
const PERSONAL_COMPOSIO_TOOLS = [
  "COMPOSIO_SEARCH_TOOLS",
  "COMPOSIO_REMOTE_WORKBENCH",
  "COMPOSIO_MULTI_EXECUTE_TOOL",
]

const FIXTURE_REPLY = "Reply from the provider fixture"
const STOP_PROMPT = "Pause this fixture response before sending text."

const McpRequest = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
})

function connectorResponse(
  request: z.infer<typeof McpRequest>,
  tools: readonly string[],
): Response {
  const reply = (result: JsonValue) =>
    Response.json({ jsonrpc: "2.0", id: request.id ?? null, result })

  switch (request.method) {
    case "server/discover":
      return Response.json({
        jsonrpc: "2.0",
        id: request.id ?? null,
        error: { code: -32601, message: "Method not found" },
      })
    case "initialize":
      return reply({
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "fixture-connector", version: "1" },
      })
    case "tools/list":
      return reply({
        tools: tools.map((name) => ({ name, inputSchema: { type: "object" } })),
      })
    case "notifications/initialized":
      return new Response(null, { status: 202 })
    default:
      throw new Error(`Unexpected connector fixture request: ${request.method}`)
  }
}

const PROVIDERS = [
  {
    id: "openai",
    key: "fixture-openai-key",
    listing: "https://api.openai.com/v1/models",
    chat: "https://api.openai.com/v1/responses",
    model: "gpt-5.5",
  },
  {
    id: "google",
    key: "fixture-google-key",
    listing: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    chat: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    model: "gemini-2.5-flash",
  },
  {
    id: "openrouter",
    key: "fixture-openrouter-key",
    listing: "https://openrouter.ai/api/v1/models",
    chat: "https://openrouter.ai/api/v1/chat/completions",
    check: "https://openrouter.ai/api/v1/key",
    model: "openrouter/auto",
  },
  {
    id: "vercel-gateway",
    key: "fixture-token-pass-key",
    listing: "https://ai-gateway.vercel.sh/v1/models",
    chat: "https://ai-gateway.vercel.sh/v1/chat/completions",
    check: "https://ai-gateway.vercel.sh/v1/credits",
    model: "moonshotai/kimi-k3.1-pro",
  },
  {
    id: "opencode-zen",
    key: "fixture-opencode-zen-key",
    listing: "https://opencode.ai/inference/v1/models",
    chat: "https://opencode.ai/inference/openai/v1/chat/completions",
    model: "gpt-6.2-sol",
  },
  {
    id: "opencode-go",
    key: "fixture-opencode-go-key",
    listing: "https://opencode.ai/inference/go/v1/models",
    chat: "https://opencode.ai/inference/go/openai/v1/chat/completions",
    model: "qwen4-max",
  },
] as const

const OpenCodeEntry = (id: string, price: number) => ({
  id,
  type: "chat",
  capabilities: { tools: { supported: true } },
  cost: { text: { input: { price }, output: { price } } },
})

function streamingReply(...chunks: JsonValue[]) {
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")

  return new Response(body, { headers: { "Content-Type": "text/event-stream" } })
}

function chatReply() {
  return streamingReply(
    {
      id: "fixture-chat",
      choices: [{ index: 0, delta: { content: FIXTURE_REPLY }, finish_reason: null }],
    },
    { id: "fixture-chat", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
  )
}

function webSearchReply() {
  return streamingReply(
    {
      id: "fixture-web-search",
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "fixture-web-tool",
                type: "function",
                function: { name: "web_search", arguments: JSON.stringify({ query: WEB_QUERY }) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    {
      id: "fixture-web-search",
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
      usage: { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 },
    },
  )
}

function connectAppReply() {
  return streamingReply(
    {
      id: "fixture-connect-app",
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: "fixture-connect-app-call",
                type: "function",
                function: {
                  name: CONNECT_APP.name,
                  arguments: JSON.stringify({ toolkit: "gmail" }),
                },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    },
    { id: "fixture-connect-app", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
  )
}

function responsesReply() {
  const item = { id: "fixture-message", type: "message", phase: "final_answer" }

  return streamingReply(
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", item_id: item.id, output_index: 0, delta: FIXTURE_REPLY },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: {} },
  )
}

function googleReply() {
  return streamingReply({
    candidates: [
      { content: { role: "model", parts: [{ text: FIXTURE_REPLY }] }, finishReason: "STOP" },
    ],
  })
}

/** Exercises BYOK through the real Worker and records only test credentials on local provider fixtures. */
export async function checkConnections(directory: string) {
  const sockets: RuntimeSocket[] = []
  const oldDiscovery = Promise.withResolvers<void>()
  const releaseDiscovery = Promise.withResolvers<void>()
  const replyStarted = Promise.withResolvers<void>()
  const releaseReply = Promise.withResolvers<void>()
  const expiryDiscovery = Promise.withResolvers<void>()
  const releaseExpiry = Promise.withResolvers<void>()
  const sessions: string[] = []
  const started = new Set<string>()
  let oldReads = 0
  let expiryReads = 0
  let pluginActive = true
  let pluginOwner = "other-fixture-user"
  let pluginDisconnects = 0
  let pluginCallback = ""
  let pluginSessions = 0
  let oldCatalogStatus = 200
  let replacementTransportStatus = 200
  const verifiedPluginLinks = new Set<string>()
  let tinyfishRequests = 0
  let exaRequests = 0
  let personalAuthorizationUrl = `${COMPOSIO_CONNECT_ORIGIN}/oauth/authorize`

  const { mf, worker, db, outbound, backgroundErrors } = await startWorker(directory, {
    plan: "connections",
    reply: "Fixture text for title generation",
    composioKey: "fixture-composio-key",
    exaKey: "fixture-exa-key",
    tinyfishKey: "fixture-tinyfish-key",
    async respond(request) {
      const auth = request.headers.get("Authorization")
      const url = new URL(request.url)

      if (url.origin === "https://backend.composio.dev") {
        assert.equal(request.headers.get("X-API-Key"), "fixture-composio-key")

        if (url.pathname === "/api/v3.1/tool_router/session") {
          const body = z.object({ user_id: z.string() }).parse(await request.json())

          assert.equal(body.user_id, USER)
          pluginSessions++
          const session = pluginSessions === 1 ? "composio_fixture_session" : "replacement_session"

          return Response.json({
            session_id: session,
            mcp: { type: "http", url: `https://backend.composio.dev/mcp/${session}` },
          })
        }

        if (url.pathname.startsWith("/mcp/")) {
          if (url.pathname.endsWith("/replacement_session") && replacementTransportStatus !== 200) {
            return new Response(null, { status: replacementTransportStatus })
          }

          if (request.method === "GET") return new Response(null, { status: 405 })

          return connectorResponse(McpRequest.parse(await request.json()), [
            "COMPOSIO_SEARCH_TOOLS",
          ])
        }

        if (url.pathname.endsWith("/toolkits")) {
          if (url.pathname.includes("/composio_fixture_session/") && oldCatalogStatus !== 200) {
            return new Response(null, { status: oldCatalogStatus })
          }

          return Response.json({
            items: [
              {
                slug: "gmail",
                name: "Gmail",
                composio_managed_auth_schemes: ["OAUTH2"],
                connected_account: pluginActive ? { id: "ca_fixture", status: "ACTIVE" } : null,
              },
            ],
          })
        }

        if (url.pathname === "/api/v3.1/tool_router/session/composio_fixture_session/link") {
          const body = z
            .object({ toolkit: z.string(), callback_url: z.url() })
            .parse(await request.json())

          assert.equal(body.toolkit, "gmail")
          pluginCallback = body.callback_url

          return Response.json({
            link_token: "fixture-link-token",
            redirect_url: "https://auth.composio.dev/fixture",
            connected_account_id: "ca_fixture",
          })
        }

        if (url.pathname === "/api/v3.1/connected_accounts/complete_auth") {
          const body = z
            .object({ session_uri: z.string(), user_id: z.string() })
            .parse(await request.json())

          assert.equal(request.method, "POST")
          assert.equal(body.user_id, USER)

          if (verifiedPluginLinks.has(body.session_uri)) return new Response(null, { status: 404 })

          verifiedPluginLinks.add(body.session_uri)

          return Response.json({ connected_account_id: "ca_fixture", toolkit_slug: "gmail" })
        }

        if (url.pathname === "/api/v3.1/connected_accounts/ca_fixture") {
          if (request.method === "DELETE") {
            pluginDisconnects++
            pluginActive = false

            return new Response(null, { status: 204 })
          }

          return Response.json({
            id: "ca_fixture",
            user_id: pluginOwner,
            toolkit: { slug: "gmail" },
          })
        }
      }

      if (url.origin === "https://api.search.tinyfish.ai") {
        assert.equal(request.headers.get("X-API-Key"), "fixture-tinyfish-key")
        assert.equal(url.searchParams.get("query"), WEB_QUERY)
        tinyfishRequests++

        if (tinyfishRequests === 1) return Response.json({ missingResults: true })

        return new Response(null, { status: 429 })
      }

      if (request.url === "https://api.exa.ai/search") {
        assert.equal(request.headers.get("X-API-Key"), "fixture-exa-key")
        assert.equal(z.object({ query: z.string() }).parse(await request.json()).query, WEB_QUERY)
        exaRequests++

        return Response.json({
          results: [{ title: "Fixture web result", url: "https://example.test" }],
        })
      }

      if (request.url === TREG_MCP_URL || request.url === TREG_CONNECTION_URL) {
        if (request.method !== "POST") return new Response(null, { status: 405 })

        if (auth === "Bearer fixture-expired-treg") {
          return new Response(null, {
            status: 401,
            headers: {
              "WWW-Authenticate": 'Bearer resource_metadata="https://oauth.fixture.test/metadata"',
            },
          })
        }

        assert.equal(auth, "Bearer fixture-treg-token")

        return connectorResponse(McpRequest.parse(await request.json()), [
          "catalog_search",
          "catalog_call_read",
          "catalog_call_write",
          "catalog_request",
        ])
      }

      if (url.origin === COMPOSIO_CONNECT_ORIGIN) {
        const key = request.headers.get("x-consumer-api-key")

        if (key) {
          assert.equal(request.url, COMPOSIO_CONNECT_URL)
          assert.equal(auth, null)
          assert.equal(request.headers.get("x-api-key"), null)

          if (key !== COMPOSIO_CONSUMER_KEY) {
            return new Response("Provider echoed " + key, { status: 401 })
          }

          if (request.method !== "POST") return new Response(null, { status: 405 })

          return connectorResponse(McpRequest.parse(await request.json()), PERSONAL_COMPOSIO_TOOLS)
        }

        if (url.pathname === "/.well-known/oauth-protected-resource") {
          return Response.json({
            resource: COMPOSIO_CONNECT_URL,
            authorization_servers: [COMPOSIO_CONNECT_ORIGIN],
          })
        }

        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return Response.json({
            issuer: COMPOSIO_CONNECT_ORIGIN,
            authorization_endpoint: personalAuthorizationUrl,
            registration_endpoint: `${COMPOSIO_LOGIN_ORIGIN}/oauth2/register`,
            token_endpoint: `${COMPOSIO_LOGIN_ORIGIN}/oauth2/token`,
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
          })
        }

        assert.equal(request.url, COMPOSIO_CONNECT_URL)

        if (request.method !== "POST") return new Response(null, { status: 405 })

        assert.equal(request.headers.get("X-API-Key"), null)

        if (!auth) {
          return new Response(null, {
            status: 401,
            headers: {
              "WWW-Authenticate": `Bearer resource_metadata="${COMPOSIO_CONNECT_ORIGIN}/.well-known/oauth-protected-resource"`,
            },
          })
        }

        assert.equal(auth, `Bearer ${PERSONAL_COMPOSIO_TOKEN}`)

        return connectorResponse(McpRequest.parse(await request.json()), PERSONAL_COMPOSIO_TOOLS)
      }

      if (url.origin === COMPOSIO_LOGIN_ORIGIN) {
        assert.equal(request.headers.get("X-API-Key"), null)

        if (url.pathname === "/oauth2/register") {
          const metadata = z.object({ redirect_uris: z.array(z.url()) }).parse(await request.json())

          assert.deepEqual(metadata.redirect_uris, [
            `${FIXTURE.origin}/agents/user-hub/${USER}/callback`,
          ])

          return Response.json(
            { ...metadata, client_id: "fixture-composio-client" },
            { status: 201 },
          )
        }

        assert.equal(url.pathname, "/oauth2/token")
        const params = new URLSearchParams(await request.text())

        assert.equal(params.get("code"), "fixture-personal-code")
        assert.equal(params.get("client_id"), "fixture-composio-client")
        assert.ok(params.get("code_verifier"))

        return Response.json({ access_token: PERSONAL_COMPOSIO_TOKEN, token_type: "Bearer" })
      }

      if (request.url === EXECUTOR_MCP_URL) {
        if (request.method !== "POST") return new Response(null, { status: 405 })

        assert.equal(auth, "Bearer fixture-own-executor")

        return connectorResponse(McpRequest.parse(await request.json()), [
          "search",
          "describe",
          "call",
          "execute",
          "resume",
        ])
      }

      if (request.url === "https://api.anthropic.com/v1/models?limit=100") {
        assert.equal(request.headers.get("X-API-Key"), ANTHROPIC_FIXTURE_KEY)

        return Response.json({
          data: [{ id: "claude-sonnet-4-6", display_name: "Claude Sonnet", type: "model" }],
          has_more: false,
        })
      }

      if (request.url === "https://models.dev/api.json") return Response.json({})

      if (request.url === `${CUSTOM}/redirect/models`) {
        assert.equal(auth, `Bearer ${NEW_KEY}`)

        return new Response(null, {
          status: 302,
          headers: { Location: "https://redirect.example.com/models" },
        })
      }

      if (request.url === `${CUSTOM}/expiry/models`) {
        expiryReads++

        if (expiryReads > 1) {
          expiryDiscovery.resolve()
          await releaseExpiry.promise
        }

        return Response.json({ data: [{ id: "expiry-model" }] })
      }

      if (request.url === `${CUSTOM}/models`) {
        if (auth === `Bearer ${OLD_KEY}`) {
          oldReads++

          if (oldReads > 1) {
            oldDiscovery.resolve()
            await releaseDiscovery.promise
          }

          return Response.json({ data: [{ id: "old-model" }] })
        }

        assert.equal(auth, `Bearer ${NEW_KEY}`)

        return Response.json({ data: [{ id: "new-model" }, { id: NEW_KEY }] })
      }

      if (request.url === `${CUSTOM}/chat/completions`) {
        assert.equal(auth, `Bearer ${NEW_KEY}`)
        const body = await request.text()

        assert.equal(z.object({ model: z.string() }).parse(JSON.parse(body)).model, "new-model")
        started.add("custom")

        if (body.includes(PARTIAL_USAGE_PROMPT)) {
          if (!body.includes('"role":"tool"')) return webSearchReply()

          return Response.json(
            { error: { message: "Fixture rejected the next step" } },
            { status: 400 },
          )
        }

        if (body.includes(WEB_PROMPT) && !body.includes('"role":"tool"')) return webSearchReply()

        if (body.includes(STOP_PROMPT)) {
          replyStarted.resolve()
          await releaseReply.promise
        }

        return chatReply()
      }

      if (
        request.url ===
        `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`
      ) {
        assert.equal(auth, `Bearer ${GATEWAY_TOKEN}`)
        assert.equal(request.headers.get("cf-aig-gateway-id"), GATEWAY)
        assert.equal(request.headers.get("cf-aig-authorization"), null)
        assert.equal(
          z.object({ model: z.string() }).parse(await request.json()).model,
          GATEWAY_MODEL,
        )
        started.add("cloudflare-gateway")

        return chatReply()
      }

      for (const provider of PROVIDERS) {
        if ("check" in provider && request.url === provider.check) {
          assert.equal(auth, `Bearer ${provider.key}`)

          if (provider.id === "vercel-gateway") return new Response(null, { status: 401 })

          return Response.json({})
        }

        if (request.url === provider.listing) {
          if (provider.id === "google") {
            assert.equal(auth, null)
            assert.equal(request.headers.get("x-goog-api-key"), provider.key)

            return Response.json({
              models: [
                {
                  name: `models/${provider.model}`,
                  supportedGenerationMethods: ["generateContent"],
                },
              ],
            })
          }

          assert.equal(auth, provider.id === "openai" ? `Bearer ${provider.key}` : null)

          const data = provider.id.startsWith("opencode")
            ? [OpenCodeEntry(provider.model, 1), OpenCodeEntry("free-model", 0)]
            : [{ id: provider.model }]

          return Response.json({ data })
        }

        if (request.url !== provider.chat) continue

        if (provider.id === "google") {
          assert.equal(auth, null)
          assert.equal(request.headers.get("x-goog-api-key"), provider.key)
          started.add(provider.id)

          return googleReply()
        }

        assert.equal(auth, `Bearer ${provider.key}`)

        const body = await request.text()

        assert.equal(z.object({ model: z.string() }).parse(JSON.parse(body)).model, provider.model)

        if (provider.id === "openrouter" && body.includes(CONNECT_PROMPT)) {
          if (!body.includes('"role":"tool"')) {
            assert.match(body, /"name":"connect_app"/)

            return connectAppReply()
          }

          assert.match(body, /The app is connected/)
        }

        if (provider.id.startsWith("opencode")) {
          const session = request.headers.get("x-opencode-session") ?? ""

          assert.match(request.headers.get("User-Agent") ?? "", /Vex/)
          assert.match(session, /^[a-f0-9]{64}$/)

          if (provider.id === "opencode-go") sessions.push(session)
        }

        started.add(provider.id)

        return provider.id === "openai" ? responsesReply() : chatReply()
      }

      return null
    },
  })

  try {
    const token = await seedOwnerSession(db, {
      userId: USER,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const headers = { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin }
    const connect = async (path: string, credential = token) => {
      const response = await worker.fetch(`${FIXTURE.origin}/agents/${path}`, {
        headers: { ...headers, Authorization: `Bearer ${credential}`, Upgrade: "websocket" },
      })

      assert.equal(response.status, 101)
      const socket = response.webSocket

      assert.ok(socket)
      sockets.push(socket)
      socket.accept()

      return socket
    }
    const hub = await connect(`user-hub/${USER}`)
    const editor = await connect(`user-hub/${USER}`)
    const claudeLogin = { engineId: "claude-code" }
    const startedLogin = await callSocket(hub, crypto.randomUUID(), "startEngineLogin", [
      claudeLogin,
    ])

    assert.equal(startedLogin.success, false)
    assert.match(startedLogin.error ?? "", /Hosted Claude plan sign-in is paused/)

    const submitted = await callSocket(hub, crypto.randomUUID(), "submitEngineLogin", [
      { ...claudeLogin, code: "fixture-login-code" },
    ])
    const status = await callSocket(hub, crypto.randomUUID(), "engineLoginStatus", [claudeLogin])

    for (const reply of [submitted, status]) {
      assert.equal(reply.success, true, reply.error ?? "RPC failed")
      const result = EngineLoginStatus.parse(reply.result)

      assert.equal(result.state, "failed")
      assert.match(result.error, /Hosted Claude plan sign-in is paused/)
    }

    const pasted = await callSocket(hub, crypto.randomUUID(), "setApiKey", [
      { provider: "claude-auth", key: "fixture-plan-token" },
    ])

    assert.equal(pasted.success, false)
    assert.match(pasted.error ?? "", /Hosted Claude plan sign-in is paused/)

    const apiKey = await callSocket(hub, crypto.randomUUID(), "setApiKey", [
      { provider: "anthropic", key: ANTHROPIC_FIXTURE_KEY },
    ])

    assert.equal(apiKey.success, true, apiKey.error ?? "Could not save the API key")
    console.log("PASS hosted Claude plan enrollment is paused and Anthropic API keys can be saved")

    const retired = await callSocket(hub, crypto.randomUUID(), "connectMcpServer", [
      { name: "gmail-native", url: "kriya://gmail" },
    ])

    assert.equal(retired.success, false)
    assert.match(retired.error ?? "", /from Apps in Settings/)

    const link = await callSocket(hub, crypto.randomUUID(), "connectPlugin", [
      { toolkit: "gmail", surface: "desktop" },
    ])

    assert.equal(link.success, true, link.error ?? "Could not start the plugin sign-in")
    const callback = new URL(pluginCallback)

    assert.equal(callback.searchParams.get("surface"), "desktop")

    const desktopReturn = await worker.fetch(callback.href, {
      headers: { Cookie: `vex_session=${token}` },
    })

    assert.match(await desktopReturn.text(), /href="vex:\/\/settings\/mcp"/)
    callback.searchParams.set("surface", "web")
    callback.searchParams.set("status", "failed")
    const webReturn = await worker.fetch(callback.href)
    const webPage = await webReturn.text()

    assert.match(webPage, /href="\/settings\/mcp\?toolkit=gmail"/)
    assert.match(webPage, /Sign-in didn't finish/)
    assert.doesNotMatch(webPage, /href="vex:\/\/settings\/mcp"/)

    callback.searchParams.set("plugin", "invalid toolkit")
    const invalidReturn = await worker.fetch(callback.href)

    assert.match(await invalidReturn.text(), /href="\/settings\/mcp"/)
    console.log("PASS plugin OAuth returns to the app or browser that opened it")

    const verificationUrl = new URL("/plugins/verify", await mf.ready)
    const sessionUri = "fixture-session-uri"

    verificationUrl.searchParams.set("session_uri", sessionUri)

    const cookie = { Cookie: `vex_session=${token}` }
    const look = await mf.dispatchFetch(verificationUrl, { headers: cookie })

    assert.equal(look.status, 200)
    assert.match(await look.text(), /Finish connecting your plugin/)
    assert.equal(look.headers.get("Referrer-Policy"), "no-referrer")
    assert.equal(verifiedPluginLinks.size, 0)

    const completePlugin = (uri: string, origin: string, signedIn: boolean) =>
      mf.dispatchFetch(new URL("/plugins/verify", verificationUrl), {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: origin,
          Cookie: signedIn ? cookie.Cookie : "",
        },
        body: new URLSearchParams({ session_uri: uri }).toString(),
      })

    assert.equal((await completePlugin(sessionUri, FIXTURE.origin, false)).status, 401)
    assert.equal((await completePlugin(sessionUri, "https://other.example", true)).status, 403)
    assert.equal(verifiedPluginLinks.size, 0)

    const verified = await completePlugin(sessionUri, FIXTURE.origin, true)

    assert.equal(verified.status, 200)
    assert.match(await verified.text(), /href="vex:\/\/settings\/mcp"/)
    assert.equal(verifiedPluginLinks.size, 1)
    assert.equal((await completePlugin(sessionUri, FIXTURE.origin, true)).status, 400)

    const inChat = await completePlugin("fixture-chat-session-uri", FIXTURE.origin, true)

    assert.equal(inChat.status, 303)
    assert.equal(inChat.headers.get("Location"), "/settings/mcp?toolkit=gmail")
    console.log(
      "PASS deferred plugin sign-in uses the authenticated owner and the saved app surface",
    )

    const disconnectPlugin = () =>
      callSocket(hub, crypto.randomUUID(), "disconnectPlugin", [{ toolkit: "gmail" }])

    assert.equal((await disconnectPlugin()).success, false)
    assert.equal(pluginDisconnects, 0)
    pluginOwner = USER
    assert.equal((await disconnectPlugin()).success, true)
    assert.equal((await disconnectPlugin()).success, true)
    assert.equal(pluginDisconnects, 1)
    console.log("PASS managed plugin disconnect requires account ownership and can be repeated")

    const mcpUrl = `${FIXTURE.origin}/api/v1/mcp-servers`
    const pluginUrl = `${FIXTURE.origin}/api/v1/plugins`
    const pluginStore = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
      name: USER,
    })

    pluginActive = true

    const initialCatalog = await worker.fetch(pluginUrl, { headers })

    assert.equal(initialCatalog.status, 200)
    assert.equal(PluginRow.array().parse(await initialCatalog.json()).length, 1)
    const originalPlugin = McpServerSummary.array()
      .parse(await (await worker.fetch(mcpUrl, { headers })).json())
      .find((server) => server.plugin)

    assert.ok(originalPlugin)
    const [assignedBot] = await pluginStore.exec("SELECT id FROM bots ORDER BY id LIMIT 1")
    const botId = z.number().parse(assignedBot?.id)
    const optIn = await callSocket(hub, crypto.randomUUID(), "setBotServers", [
      { botId, serverIds: [originalPlugin.id] },
    ])

    assert.equal(optIn.success, true)
    const openrouter = PROVIDERS.find(({ id }) => id === "openrouter")

    assert.ok(openrouter)
    assert.equal(
      (
        await callSocket(hub, crypto.randomUUID(), "setApiKey", [
          { provider: openrouter.id, key: openrouter.key },
        ])
      ).success,
      true,
    )
    assert.equal(
      (
        await callSocket(hub, crypto.randomUUID(), "updateBot", [
          { botId, engineId: openrouter.id, model: openrouter.model },
        ])
      ).success,
      true,
    )
    const connectionChat = await connect(`bot-agent/${USER}:${botId}`)
    const connectionThread = await callSocket(connectionChat, crypto.randomUUID(), "createThread")
    const { id: connectionThreadId } = z
      .object({ id: z.int().positive() })
      .parse(connectionThread.result)

    pluginActive = false
    const connecting = await callSocket(connectionChat, crypto.randomUUID(), "send", [
      { threadId: connectionThreadId, clientId: crypto.randomUUID(), text: CONNECT_PROMPT },
    ])
    const { turnId: connectionTurnId } = z
      .object({ turnId: z.int().positive() })
      .parse(connecting.result)
    const connectionEvents = async () => {
      const replay = await callSocket(connectionChat, crypto.randomUUID(), "subscribe", [
        { threadId: connectionThreadId, fromSeq: 0 },
      ])

      return ThreadReplay.parse(replay.result).events.flatMap((record) =>
        record.turnId === connectionTurnId ? [record.event] : [],
      )
    }
    let connectionCard
    const openCardDeadline = Date.now() + 5_000

    while (!connectionCard) {
      const events = await connectionEvents()

      connectionCard = events.find(
        (event) => event.type === "approval" && event.action === CONNECT_APP.name,
      )
      assert.ok(Date.now() < openCardDeadline, JSON.stringify(events))

      if (!connectionCard) await Bun.sleep(25)
    }

    assert.equal(connectionCard.type, "approval")
    const cardId = connectionCard.cardId
    const continueChat = () =>
      callSocket(connectionChat, crypto.randomUUID(), "answer", [{ cardId, decision: "allow" }])
    const premature = await continueChat()

    assert.equal(premature.result, "connection_required")
    assert.equal(
      (await connectionEvents()).some((event) => event.type === "answer"),
      false,
    )
    pluginActive = true
    assert.equal(
      (await callSocket(hub, crypto.randomUUID(), "setBotServers", [{ botId, serverIds: [] }]))
        .success,
      true,
    )
    const revoked = await continueChat()

    assert.equal(revoked.result, "access_changed")
    assert.equal(
      (
        await callSocket(hub, crypto.randomUUID(), "setBotServers", [
          { botId, serverIds: [originalPlugin.id] },
        ])
      ).success,
      true,
    )
    const continued = await Promise.all([continueChat(), continueChat()])

    assert.ok(continued.some((reply) => reply.success && !reply.result))

    const resumeDeadline = Date.now() + 5_000

    for (;;) {
      const events = await connectionEvents()

      if (events.some((event) => event.type === "done")) {
        assert.equal(events.filter((event) => event.type === "answer").length, 1)
        assert.equal(
          events.map((event) => (event.type === "text" ? event.delta : "")).join(""),
          FIXTURE_REPLY,
        )
        break
      }

      assert.ok(Date.now() < resumeDeadline, JSON.stringify(events))
      await Bun.sleep(25)
    }

    console.log("PASS chat waits for a connected app and active bot grant before resuming once")
    const searchPlugins = (value: string) => worker.fetch(`${pluginUrl}?q=${value}`, { headers })

    oldCatalogStatus = 503
    assert.equal((await searchPlugins("gmail")).status, 500)
    assert.equal(pluginSessions, 1)

    oldCatalogStatus = 404
    replacementTransportStatus = 503
    const recovered = await Promise.all([searchPlugins("gmail"), searchPlugins("mail")])

    for (const response of recovered) {
      assert.equal(response.status, 200)
      const [plugin] = PluginRow.array().parse(await response.json())

      assert.equal(plugin?.id, "gmail")
      assert.equal(plugin?.state, "connected")
    }

    const unavailablePlugin = McpServerSummary.array()
      .parse(await (await worker.fetch(mcpUrl, { headers })).json())
      .find((server) => server.plugin)

    assert.ok(unavailablePlugin)
    assert.notEqual(unavailablePlugin.state, "ready")
    replacementTransportStatus = 200
    assert.equal((await searchPlugins("gmail")).status, 200)

    const repairedServers = McpServerSummary.array().parse(
      await (await worker.fetch(mcpUrl, { headers })).json(),
    )
    const repaired = repairedServers.find((server) => server.plugin)

    assert.equal(pluginSessions, 2)
    assert.equal(pluginDisconnects, 1)
    assert.ok(repaired)
    assert.notEqual(repaired.id, originalPlugin.id)
    assert.equal(repaired.state, "ready")
    assert.equal(
      repairedServers.some((server) => server.id === originalPlugin.id),
      false,
    )
    assert.equal(repaired.url, "https://backend.composio.dev/mcp/replacement_session")
    assert.deepEqual(
      await pluginStore.exec("SELECT server_id FROM bot_mcp_servers WHERE bot_id = ?", botId),
      [],
    )
    console.log(
      "PASS Composio restores its catalog and tool access separately without reusing grants",
    )

    const connectTreg = {
      method: "POST",
      body: JSON.stringify({
        name: "treg",
        url: TREG_MCP_URL,
        bearerToken: "fixture-treg-token",
      }),
    }
    const unsigned = await worker.fetch(mcpUrl, {
      ...connectTreg,
      headers: { Origin: FIXTURE.origin, "Content-Type": "application/json" },
    })

    assert.equal(unsigned.status, 401)
    await unsigned.text()
    const treg = await worker.fetch(mcpUrl, {
      ...connectTreg,
      headers: { ...headers, "Content-Type": "application/json" },
    })

    assert.equal(treg.status, 201)
    const tregId = McpServerSummary.parse(await treg.json()).id
    const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
      name: USER,
    })
    const [storedTreg] = await storage.exec(
      "SELECT instr(server_options, ?) AS raw FROM cf_agents_mcp_servers WHERE id = ?",
      "fixture-treg-token",
      tregId,
    )

    assert.deepEqual(
      storedTreg,
      { raw: 0 },
      "MCP connection metadata must only hold public options",
    )

    const executor = await callSocket(hub, crypto.randomUUID(), "connectMcpServer", [
      { name: "executor", url: EXECUTOR_MCP_URL, bearerToken: "fixture-own-executor" },
    ])

    assert.equal(executor.success, true, executor.error ?? "Executor could not connect")

    const mcpServers = await worker.fetch(`${FIXTURE.origin}/api/v1/mcp-servers`, { headers })

    assert.equal(mcpServers.status, 200)
    const initialServers = McpServerSummary.array().parse(await mcpServers.json())
    const connected = initialServers.find((server) => server.url === TREG_MCP_URL)

    assert.equal(connected?.state, "ready")
    assert.deepEqual(
      connected.tools.map((tool) => tool.name),
      ["catalog_search", "catalog_call_read"],
    )

    await storage.exec(
      `INSERT INTO cf_agents_mcp_servers (id, name, server_url, callback_url, server_options)
       VALUES ('legacy-treg', 'legacy-treg', ?, ?, ?)`,
      TREG_CONNECTION_URL,
      `${FIXTURE.origin}/agents/user-hub/${USER}/callback`,
      JSON.stringify({
        transport: { requestInit: { headers: { Authorization: "Bearer fixture-treg-token" } } },
      }),
    )
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
      name: USER,
      webSockets: "hibernate",
    })
    const restoredServersById = new Map<string, McpServerSummary>()

    for (let attempt = 0; attempt < 40; attempt++) {
      const restored = await worker.fetch(`${FIXTURE.origin}/api/v1/mcp-servers`, { headers })
      const servers = McpServerSummary.array().parse(await restored.json())

      for (const server of servers) {
        if (server.state === "ready") restoredServersById.set(server.id, server)
      }

      if (restoredServersById.has(tregId) && restoredServersById.has("legacy-treg")) break

      await Bun.sleep(25)
    }

    assert.ok(restoredServersById.has(tregId), "Could not reconnect with a sealed bearer token")
    const legacyTreg = restoredServersById.get("legacy-treg")

    assert.ok(legacyTreg, "Could not reconnect an older bearer-token connector")
    assert.deepEqual(
      legacyTreg.tools.map((tool) => tool.name),
      ["catalog_search", "catalog_call_read"],
    )
    const [storedLegacyTreg] = await storage.exec(
      "SELECT instr(server_options, ?) AS raw FROM cf_agents_mcp_servers WHERE id = 'legacy-treg'",
      "fixture-treg-token",
    )

    assert.deepEqual(storedLegacyTreg, { raw: 0 }, "An older connector must seal its token")
    console.log("PASS Treg finds catalog tools and restores both new and migrated bearer tokens")

    const expiredTreg = await worker.fetch(mcpUrl, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "expired-treg",
        url: TREG_MCP_URL,
        bearerToken: "fixture-expired-treg",
      }),
    })

    assert.equal(expiredTreg.status, 400)
    assert.deepEqual(await expiredTreg.json(), {
      error: "The MCP server could not connect with this bearer token.",
    })
    assert.equal(outbound.includes("https://oauth.fixture.test"), false)
    assert.deepEqual(
      await storage.exec("SELECT id FROM cf_agents_mcp_servers WHERE name = 'expired-treg'"),
      [],
    )
    console.log("PASS a rejected static token does not start OAuth or leave a connector")

    const disconnected = await worker.fetch(`${mcpUrl}/${tregId}`, { method: "DELETE", headers })

    assert.equal(disconnected.status, 200)
    await disconnected.text()
    const remaining = await worker.fetch(mcpUrl, { headers })
    const remainingServers = McpServerSummary.array().parse(await remaining.json())

    assert.equal(
      remainingServers.some((server) => server.id === tregId),
      false,
    )
    console.log("PASS authenticated HTTP connects and disconnects a connector")

    const connectComposioKey = (key: string) =>
      worker.fetch(mcpUrl, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "composio-connect",
          url: COMPOSIO_CONNECT_URL,
          composioConnectKey: key,
        }),
      })
    const priorOutbound = outbound.length
    const rejectedDeveloperKey = await connectComposioKey("ak_fixture_developer")

    assert.equal(rejectedDeveloperKey.status, 400)
    await rejectedDeveloperKey.text()
    assert.equal(outbound.length, priorOutbound)

    const rejectedConsumerKey = await connectComposioKey("ck_fixture_invalid")

    assert.equal(rejectedConsumerKey.status, 400)
    assert.deepEqual(await rejectedConsumerKey.json(), {
      error: "Could not connect with this Composio Connect key.",
    })
    assert.ok(outbound.slice(priorOutbound).every((origin) => origin === COMPOSIO_CONNECT_ORIGIN))

    const keyConnection = await connectComposioKey(COMPOSIO_CONSUMER_KEY)

    assert.equal(keyConnection.status, 201, await keyConnection.clone().text())
    const keyed = McpServerSummary.parse(await keyConnection.json())

    assert.equal(keyed.state, "ready")
    assert.equal(keyed.authUrl, null)
    assert.deepEqual(
      keyed.tools.map((tool) => tool.name),
      ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL"],
    )
    assert.deepEqual(
      await storage.exec("SELECT id FROM cf_agents_mcp_servers WHERE id = ?", keyed.id),
      [],
    )
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
      name: USER,
      webSockets: "hibernate",
    })
    const restoredKeyedServers = await worker.fetch(mcpUrl, { headers })
    const restoredKeyed = McpServerSummary.array()
      .parse(await restoredKeyedServers.json())
      .find((server) => server.id === keyed.id)

    assert.equal(restoredKeyed?.state, "ready")
    assert.deepEqual(restoredKeyed.tools, keyed.tools)

    const removedKey = await worker.fetch(`${mcpUrl}/${keyed.id}`, { method: "DELETE", headers })

    assert.equal(removedKey.status, 200)
    await removedKey.text()
    const afterKeyRemoval = await worker.fetch(mcpUrl, { headers })

    assert.equal(
      McpServerSummary.array()
        .parse(await afterKeyRemoval.json())
        .some((server) => server.id === keyed.id),
      false,
    )
    console.log("PASS Composio Connect requires a consumer key and keeps its tools after a wake")

    function startRemote(name: string, url: string) {
      return worker.fetch(mcpUrl, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ name, url }),
      })
    }

    const outgoingBeforeValidation = outbound.length

    for (const url of ["http://mcp.example.test/mcp", "https://test-user@mcp.example.test/mcp"]) {
      const refused = await startRemote("unsafe-mcp", url)

      assert.equal(refused.status, 400)
      await refused.text()
    }

    assert.equal(outbound.length, outgoingBeforeValidation)
    const secureAuthorizationUrl = personalAuthorizationUrl

    personalAuthorizationUrl = "http://login.example.test/authorize"
    const unsafeSignIn = await startRemote("unsafe-sign-in", COMPOSIO_CONNECT_URL)

    personalAuthorizationUrl = secureAuthorizationUrl
    assert.equal(unsafeSignIn.status, 500)
    await unsafeSignIn.text()

    const afterUnsafeSignIn = await worker.fetch(mcpUrl, { headers })
    const refusedServer = McpServerSummary.array()
      .parse(await afterUnsafeSignIn.json())
      .find((server) => server.name === "unsafe-sign-in")

    assert.ok(!refusedServer?.authUrl)
    console.log("PASS remote MCP addresses and discovered sign-in pages require HTTPS")

    const personal = await callSocket(hub, crypto.randomUUID(), "connectMcpServer", [
      { name: "composio-connect", url: COMPOSIO_CONNECT_URL },
    ])

    assert.equal(personal.success, true, personal.error ?? "Composio Connect could not connect")
    const personalSignIn = McpServerSummary.parse(personal.result)

    assert.equal(personalSignIn.state, "authenticating")
    assert.ok(personalSignIn.authUrl)
    const stale = new URL(personalSignIn.authUrl)
    const staleState = `missing-state.${personalSignIn.id}`

    // Restore the same pending connector with an authorization URL whose state is no longer stored.
    stale.searchParams.set("state", staleState)
    await storage.exec(
      "UPDATE cf_agents_mcp_servers SET auth_url = ? WHERE id = ?",
      stale.toString(),
      personalSignIn.id,
    )
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
      name: USER,
      webSockets: "hibernate",
    })
    const retry = await worker.fetch(mcpUrl, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "composio-connect", url: COMPOSIO_CONNECT_URL }),
    })

    assert.equal(retry.status, 201, await retry.clone().text())
    const renewedSignIn = McpServerSummary.parse(await retry.json())

    assert.equal(renewedSignIn.id, personalSignIn.id)
    assert.equal(renewedSignIn.state, "authenticating")
    assert.ok(renewedSignIn.authUrl)
    const authorize = new URL(renewedSignIn.authUrl)

    assert.notEqual(authorize.searchParams.get("state"), staleState)
    assert.equal(authorize.origin, COMPOSIO_CONNECT_ORIGIN)
    assert.equal(authorize.pathname, "/oauth/authorize")
    assert.equal(authorize.searchParams.get("code_challenge_method"), "S256")
    const callbackUri = authorize.searchParams.get("redirect_uri")
    const state = authorize.searchParams.get("state")

    assert.ok(callbackUri)
    assert.ok(state)
    const personalCallback = new URL(callbackUri)

    personalCallback.searchParams.set("state", state)
    personalCallback.searchParams.set("code", "fixture-personal-code")
    const anonymousCallback = await worker.fetch(personalCallback.toString(), {
      redirect: "manual",
    })

    assert.equal(anonymousCallback.status, 401)
    assert.equal(anonymousCallback.headers.get("Cache-Control"), "no-store")
    assert.equal(anonymousCallback.headers.get("Referrer-Policy"), "no-referrer")
    const signInLink = /href="(\/sign-in\?redirect=[^"]+)"/.exec(
      await anonymousCallback.text(),
    )?.[1]

    assert.ok(signInLink)
    const returnTo = new URL(signInLink, FIXTURE.origin).searchParams.get("redirect")

    assert.equal(returnTo, personalCallback.pathname + personalCallback.search)
    const signIn = await worker.fetch(`${FIXTURE.origin}${signInLink}`, { redirect: "manual" })

    assert.equal(signIn.status, 302, await signIn.clone().text())
    assert.match(signIn.headers.get("Set-Cookie") ?? "", /HttpOnly/)
    assert.doesNotMatch(signIn.headers.get("Location") ?? "", /fixture-personal-code/)
    await signIn.text()
    const finished = await worker.fetch(`${FIXTURE.origin}${returnTo}`, {
      headers: cookie,
      redirect: "manual",
    })

    assert.ok(finished.status >= 200 && finished.status < 400)
    await finished.text()

    let personalServer: McpServerSummary | undefined

    for (let attempt = 0; attempt < 40; attempt++) {
      const withPersonal = await worker.fetch(`${FIXTURE.origin}/api/v1/mcp-servers`, { headers })

      personalServer = McpServerSummary.array()
        .parse(await withPersonal.json())
        .find((server) => server.id === personalSignIn.id)

      if (personalServer?.state === "ready" || personalServer?.state === "failed") break

      await Bun.sleep(25)
    }

    assert.equal(
      personalServer?.state,
      "ready",
      personalServer?.error ?? "Composio sign-in stalled",
    )
    assert.deepEqual(
      personalServer.tools.map((tool) => tool.name),
      ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL"],
    )
    console.log(
      "PASS personal Composio resumes after Vex sign-in on the same connector and exposes only named actions",
    )

    const executorServer = initialServers.find((server) => server.url === EXECUTOR_MCP_URL)

    assert.equal(executorServer?.state, "ready")
    assert.deepEqual(
      executorServer.tools.map((tool) => tool.name),
      ["search", "describe", "call"],
    )
    console.log("PASS Executor uses the owner's bearer token and exposes named calls")

    const old = await callSocket(editor, crypto.randomUUID(), "setCustomProvider", [
      { baseUrl: CUSTOM, model: "old-model", key: OLD_KEY },
    ])

    assert.equal(old.success, true, old.error ?? "RPC failed")
    const race = callSocket(hub, crypto.randomUUID(), "listModels", [{ engineId: "custom" }])

    await Promise.race([
      oldDiscovery.promise,
      race.then((result) => {
        throw new Error(`Expected an in-flight discovery: ${JSON.stringify(result)}`)
      }),
    ])

    const replaced = await callSocket(editor, crypto.randomUUID(), "setCustomProvider", [
      { baseUrl: CUSTOM, model: "new-model", key: NEW_KEY },
    ])

    assert.equal(replaced.success, true, replaced.error ?? "RPC failed")
    releaseDiscovery.resolve()

    const discovered = await race

    assert.equal(discovered.success, true, discovered.error ?? "RPC failed")
    assert.deepEqual(
      ModelInfo.array()
        .parse(discovered.result)
        .map((model) => model.id),
      ["new-model"],
    )
    const cached = await callSocket(hub, crypto.randomUUID(), "listModels", [
      { engineId: "custom" },
    ])

    assert.deepEqual(cached.result, discovered.result)

    const gateway = await callSocket(hub, crypto.randomUUID(), "setApiKey", [
      {
        provider: "cloudflare-gateway",
        key: GATEWAY_TOKEN,
        accountId: ACCOUNT,
        gatewayId: GATEWAY,
        model: GATEWAY_MODEL,
      },
    ])

    assert.equal(gateway.success, true, gateway.error ?? "RPC failed")
    assert.equal(ApiKeySummary.parse(gateway.result).last4, GATEWAY_TOKEN.slice(-4))
    const custom = await worker.fetch(`${FIXTURE.origin}/api/v1/custom-provider`, { headers })

    assert.equal(custom.status, 200)
    assert.equal(z.object({ model: z.string() }).parse(await custom.json()).model, "new-model")
    const cloudflareModels = await callSocket(hub, crypto.randomUUID(), "listModels", [
      { engineId: "cloudflare-gateway" },
    ])

    assert.deepEqual(
      ModelInfo.array()
        .parse(cloudflareModels.result)
        .map((model) => model.id),
      [GATEWAY_MODEL],
    )

    for (const provider of PROVIDERS) {
      const saved = await callSocket(hub, crypto.randomUUID(), "setApiKey", [
        { provider: provider.id, key: provider.key },
      ])
      const listed = await callSocket(hub, crypto.randomUUID(), "listModels", [
        { engineId: provider.id },
      ])

      assert.equal(saved.success, true, saved.error ?? "RPC failed")
      assert.equal(listed.success, true, listed.error ?? "RPC failed")
      const ids = new Set(
        ModelInfo.array()
          .parse(listed.result)
          .map((model) => model.id),
      )

      assert.ok(ids.has(provider.model))

      if (provider.id === "opencode-zen") assert.ok(!ids.has("free-model"))
    }

    const roster = await callSocket(hub, crypto.randomUUID(), "listBots")
    const bot = z
      .array(z.object({ id: z.int(), kind: z.string() }))
      .parse(roster.result)
      .find((entry) => entry.kind === "vector")

    assert.ok(bot)
    const chat = await connect(`bot-agent/${USER}:${bot.id}`)
    const thread = await callSocket(chat, crypto.randomUUID(), "createThread")
    const { id: threadId } = z.object({ id: z.int().positive() }).parse(thread.result)

    for (const [engineId, model] of [
      ["custom", "new-model"],
      ["cloudflare-gateway", "default"],
      ...PROVIDERS.map((provider) => [provider.id, provider.model] as const),
      ["opencode-go", "qwen4-max"],
    ] as const) {
      const changed = await callSocket(hub, crypto.randomUUID(), "updateBot", [
        { botId: bot.id, engineId, model },
      ])

      assert.equal(changed.success, true, changed.error ?? "RPC failed")
      const sent = await callSocket(chat, crypto.randomUUID(), "send", [
        { threadId, clientId: crypto.randomUUID(), text: "Explain this fixture’s project." },
      ])

      assert.equal(sent.success, true, sent.error ?? "RPC failed")
      const { turnId } = z.object({ turnId: z.int().positive() }).parse(sent.result)
      const deadline = Date.now() + 5000
      let reply = ""

      while (Date.now() < deadline) {
        const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
          { threadId, fromSeq: 0 },
        ])
        const events = ThreadReplay.parse(replay.result).events.flatMap((record) =>
          record.turnId === turnId ? [record.event] : [],
        )
        const failure = events.find((event) => event.type === "error")

        assert.equal(failure, undefined, `${engineId}: ${JSON.stringify(failure)}`)

        if (events.some((event) => event.type === "done")) {
          reply = events.map((event) => (event.type === "text" ? event.delta : "")).join("")
          break
        }

        await Bun.sleep(25)
      }

      assert.equal(reply, FIXTURE_REPLY, engineId)
      assert.ok(started.has(engineId), engineId)
    }

    const switched = await callSocket(hub, crypto.randomUUID(), "updateBot", [
      { botId: bot.id, engineId: "custom", model: "new-model" },
    ])

    assert.equal(switched.success, true, switched.error ?? "Could not choose the custom provider")
    const sending = await callSocket(chat, crypto.randomUUID(), "send", [
      { threadId, clientId: crypto.randomUUID(), text: STOP_PROMPT },
    ])
    const waitingTurn = z.object({ turnId: z.int().positive() }).parse(sending.result).turnId
    const ready = await Promise.race([replyStarted.promise.then(() => true), Bun.sleep(5000)])

    assert.equal(ready, true, "custom provider never received the stopped turn")
    const stopped = await callSocket(chat, crypto.randomUUID(), "stop", [{ threadId }])

    assert.equal(stopped.success, true, stopped.error ?? "Stop failed")
    releaseReply.resolve()

    const deadline = Date.now() + 5000

    while (true) {
      const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
        { threadId, fromSeq: 0 },
      ])
      const events = ThreadReplay.parse(replay.result).events.filter(
        (record) => record.turnId === waitingTurn,
      )

      assert.ok(events.every((record) => record.event.type !== "text"))

      if (events.some((record) => record.event.type === "done")) break

      assert.ok(Date.now() < deadline, "the stopped turn did not end")
      await Bun.sleep(25)
    }

    const month = new Date().toISOString().slice(0, 7)

    await db
      .prepare(
        "INSERT INTO platform_web_usage (pool, period, user_id, units) VALUES ('exa', ?, 'other-fixture', 9993000)",
      )
      .bind(month)
      .run()

    for (const expected of ["Fixture web result", "usage limit"]) {
      const webThread = await callSocket(chat, crypto.randomUUID(), "createThread")
      const webThreadId = z.object({ id: z.int().positive() }).parse(webThread.result).id
      const sent = await callSocket(chat, crypto.randomUUID(), "send", [
        { threadId: webThreadId, clientId: crypto.randomUUID(), text: WEB_PROMPT },
      ])

      assert.equal(sent.success, true, sent.error ?? "Could not start web fixture")
      const webDeadline = Date.now() + 10_000

      while (true) {
        const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
          { threadId: webThreadId, fromSeq: 0 },
        ])
        const events = ThreadReplay.parse(replay.result).events

        if (events.some((record) => record.event.type === "done")) {
          assert.ok(JSON.stringify(events).includes(expected), `Missing tool result: ${expected}`)
          break
        }

        assert.ok(Date.now() < webDeadline, "The web fixture did not finish")
        await Bun.sleep(25)
      }
    }

    assert.equal(tinyfishRequests, 2)
    assert.equal(exaRequests, 1)
    const spent = await db
      .prepare(
        "SELECT SUM(units) AS total FROM platform_web_usage WHERE pool = 'exa' AND period = ?",
      )
      .bind(month)
      .first<{ total: number }>()

    assert.equal(spent?.total, 10_000_000)
    console.log("PASS web research falls back once and stops at the shared Exa allowance")

    const partialThread = await callSocket(chat, crypto.randomUUID(), "createThread")
    const partialThreadId = z.object({ id: z.int().positive() }).parse(partialThread.result).id
    const partial = await callSocket(chat, crypto.randomUUID(), "send", [
      { threadId: partialThreadId, clientId: crypto.randomUUID(), text: PARTIAL_USAGE_PROMPT },
    ])

    assert.equal(partial.success, true, partial.error ?? "Could not start usage fixture")
    const partialDeadline = Date.now() + 10_000

    while (true) {
      const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
        { threadId: partialThreadId, fromSeq: 0 },
      ])
      const events = ThreadReplay.parse(replay.result).events.map((record) => record.event)
      const failure = events.findIndex((event) => event.type === "error")

      if (failure >= 0) {
        const usage = events.slice(0, failure).filter((event) => event.type === "usage")

        assert.deepEqual(usage, [
          { type: "usage", inputTokens: 7, outputTokens: 3, contextTokens: 10 },
        ])
        break
      }

      assert.ok(Date.now() < partialDeadline, "The usage fixture did not fail")
      await Bun.sleep(25)
    }

    console.log("PASS completed model steps report usage even if the next step fails")

    const redirect = await callSocket(hub, crypto.randomUUID(), "setCustomProvider", [
      {
        baseUrl: `${CUSTOM}/redirect`,
        model: "manual-model",
        key: NEW_KEY,
      },
    ])

    assert.equal(redirect.success, true, redirect.error ?? "Redirected probe should not block save")
    const redirected = await callSocket(hub, crypto.randomUUID(), "listModels", [
      { engineId: "custom" },
    ])

    assert.deepEqual(
      ModelInfo.array()
        .parse(redirected.result)
        .map((model) => model.id),
      ["manual-model"],
    )
    const expiryProvider = await callSocket(hub, crypto.randomUUID(), "setCustomProvider", [
      { baseUrl: `${CUSTOM}/expiry`, model: "expiry-model", key: NEW_KEY },
    ])

    assert.equal(expiryProvider.success, true, expiryProvider.error ?? "RPC failed")
    const shortToken = "expiry-session-token-0123456789abcdefghijkl"
    const shortHash = await tokenHash(shortToken)
    const expiresAt = Date.now() + 1500

    await db
      .prepare(
        "INSERT INTO workos_sessions (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at) VALUES (?, ?, ?, 'sealed_smoke', ?, ?)",
      )
      .bind(shortHash, USER, "expiry-discovery", expiresAt, expiresAt + 3_600_000)
      .run()

    const expiring = await connect(`user-hub/${USER}`, shortToken)
    const pending = assert.rejects(
      callSocket(expiring, crypto.randomUUID(), "listModels", [{ engineId: "custom" }]),
      /Socket closed before listModels answered/,
    )

    assert.equal(
      await Promise.race([expiryDiscovery.promise.then(() => true), Bun.sleep(3500)]),
      true,
      "The expiring session did not start its callable",
    )
    await Bun.sleep(Math.max(0, expiresAt - Date.now() + 20))
    releaseExpiry.resolve()
    await pending
    console.log("PASS a callable started before WorkOS access expiry sends no late result")

    assert.equal(sessions.length, 2)
    assert.equal(sessions[0], sessions[1])
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log(
      "PASS connection keys, catalog rotation, isolated provider routing, and streamed replies",
    )
  } finally {
    releaseDiscovery.resolve()
    releaseReply.resolve()
    releaseExpiry.resolve()

    for (const socket of sockets) socket.close(1000, "Connections smoke finished")

    await mf.dispose()
  }
}
