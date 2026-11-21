import assert from "node:assert/strict"

import { open, seal } from "@vex/server/vault/sealing"
import { deriveUserKey } from "@vex/server/vault/user-key"
import { Miniflare } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "credential_rotation_fixture"
const API_KEY = "old-provider-key-only-for-vex-rotation-smoke"
const REPLACEMENT = "new-provider-key-only-for-vex-rotation-smoke"
const PROFILE = JSON.stringify({
  cookies: [],
  storage: { "https://example.test": { demo: API_KEY } },
})
const GRANT = JSON.stringify({
  accessToken: API_KEY,
  refreshToken: null,
  expiresAt: 50,
  scope: null,
})
const CURRENT = Buffer.alloc(32, 7).toString("base64")
const PREVIOUS = Buffer.alloc(32, 19).toString("base64")
const RotationCount = z
  .object({ current: z.int(), resealed: z.int(), unverified: z.int() })
  .strict()
const RotationReport = z
  .object({
    scope: z.literal("user-hub"),
    previousKeyConfigured: z.boolean(),
    families: z
      .object({
        apiKeys: RotationCount,
        browserProfiles: RotationCount,
        customProvider: RotationCount,
        nativeMcpGrants: RotationCount,
        mcpOAuthTokens: RotationCount,
      })
      .strict(),
  })
  .strict()
const BlobRow = z.object({ ciphertext: z.string(), iv: z.string() })
const BotRotationReport = z
  .object({
    scope: z.literal("bot"),
    previousKeyConfigured: z.literal(true),
    secrets: RotationCount,
  })
  .strict()

async function checkBotRotation(
  runtime: Awaited<ReturnType<typeof startWorker>>,
  botId: number,
  token: string,
) {
  const { worker, db, mf } = runtime
  const path = `${FIXTURE.origin}/api/v1/bots/${botId}/credential-rotation`
  const origin = { Origin: FIXTURE.origin }
  const headers = { ...origin, Authorization: `Bearer ${token}` }
  const another = await seedOwnerSession(db, {
    userId: "credential_rotation_other",
    token: "rotation-other-session-never-a-credential-01",
    email: "rotation-other@example.test",
  })

  assert.equal((await worker.fetch(path, { method: "POST", headers: origin })).status, 401)
  const denied = await worker.fetch(path, {
    method: "POST",
    headers: { ...origin, Authorization: `Bearer ${another}` },
  })

  assert.equal(denied.status, 404)

  const initialized = await worker.fetch(`${FIXTURE.origin}/api/v1/bots/${botId}/secrets`, {
    headers,
  })

  assert.equal(initialized.status, 200)
  await initialized.text()

  const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", {
    name: `${USER}:${botId}`,
  })
  const previous = await deriveUserKey(PREVIOUS, USER)
  const context = `bot_secrets:${botId}:old`
  const old = await seal(previous, API_KEY, context)
  const wrong = await seal(previous, API_KEY, `bot_secrets:${botId + 1}:wrong`)
  const placement = JSON.stringify({
    kind: "header",
    name: "Authorization",
    template: "Bearer {value}",
  })

  await storage.exec(
    `INSERT INTO secrets (name, origin, placement, purpose, ciphertext, iv, created_at, updated_at)
     VALUES ('old', 'https://example.test', ?, 'Fixture', ?, ?, 1, 1),
            ('wrong', 'https://example.test', ?, 'Fixture', ?, ?, 1, 1)`,
    placement,
    old.ciphertext,
    old.iv,
    placement,
    wrong.ciphertext,
    wrong.iv,
  )

  const verify = async () => {
    const response = await worker.fetch(path, { method: "POST", headers })

    assert.equal(response.status, 200)
    assert.equal(response.headers.get("Cache-Control"), "private, no-store")

    return BotRotationReport.parse(await response.json()).secrets
  }

  assert.deepEqual(await verify(), { current: 0, resealed: 1, unverified: 1 })
  assert.deepEqual(await verify(), { current: 1, resealed: 0, unverified: 1 })
  const connected = await worker.fetch(`${FIXTURE.origin}/agents/bot-agent/${USER}:${botId}`, {
    headers: { ...headers, Upgrade: "websocket" },
  })
  const socket = connected.webSocket

  assert.equal(connected.status, 101)
  assert.ok(socket)
  socket.accept()

  try {
    await storage.exec(
      "UPDATE secrets SET ciphertext = ?, iv = ? WHERE name = 'old'",
      old.ciphertext,
      old.iv,
    )
    const [replace] = await Promise.all([
      callSocket(socket, crypto.randomUUID(), "replaceSecret", [
        { name: "old", value: REPLACEMENT },
      ]),
      verify(),
    ])

    assert.equal(replace.success, true)
    const removal = await callSocket(socket, crypto.randomUUID(), "deleteSecret", [
      { name: "wrong" },
    ])

    assert.equal(removal.success, true)
  } finally {
    socket.close()
  }

  const [row] = await storage.exec(
    "SELECT hex(ciphertext) AS ciphertext, hex(iv) AS iv FROM secrets WHERE name = 'old'",
  )
  const stored = BlobRow.parse(row)
  const active = {
    ciphertext: Uint8Array.from(Buffer.from(stored.ciphertext, "hex")).buffer,
    iv: Uint8Array.from(Buffer.from(stored.iv, "hex")).buffer,
  }

  assert.equal(await open(await deriveUserKey(CURRENT, USER), active, context), REPLACEMENT)
  assert.deepEqual(await verify(), { current: 1, resealed: 0, unverified: 0 })
}

async function checkSdkTokenRotation() {
  const bundle = await Bun.build({
    entrypoints: [
      new URL(import.meta.resolve("@vex/server/connectors/mcp/oauth-provider")).pathname,
    ],
    target: "browser",
    format: "esm",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
  })
  const entry = bundle.outputs.find(({ kind }) => kind === "entry-point")

  assert.ok(bundle.success && entry)

  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: "mcp-rotation-fixture",
          compatibilityDate: "2026-11-04",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modules: {
              "oauth.js": { type: "esm", contents: await entry.text() },
              "index.js": {
                type: "esm",
                contents: `
            import { DurableObject } from "cloudflare:workers"
                  import { SealedMcpOAuthProvider, verifyMcpTokenRotation } from "./oauth.js"

            export class Fixture extends DurableObject {
              async fetch() {
                const key = (byte) => crypto.subtle.importKey(
                  "raw", new Uint8Array(32).fill(byte), "AES-GCM", false, ["encrypt", "decrypt"]
                )
                const current = await key(7)
                const previous = await key(19)
                const iv = new Uint8Array(12)
                const encoder = new TextEncoder()
                const value = { access_token: "synthetic-sdk-token", token_type: "Bearer" }
                const ciphertext = await crypto.subtle.encrypt({
                  name: "AES-GCM", iv, additionalData: encoder.encode("mcp_tokens:old"),
                }, previous, encoder.encode(JSON.stringify(value)))
                const storage = this.ctx.storage

                await storage.put(Object.fromEntries(Array.from({ length: 33 }, (_, index) => [
                  "/user/ignored/client_" + index + "/client_info/", { untouched: true }
                ])))
                await storage.put("/user/legacy/https://client.example/token", value)
                await storage.put("/user/old/client/token", { sealed: 1, iv: iv.buffer, ciphertext })
                await storage.put("/user/damaged/client/token", { sealed: 1, iv: iv.buffer, ciphertext })
                await storage.put("/other-user/isolate/client/token", value)
                        const disappearing = "/user/old/disconnected/token"
                        await storage.put(disappearing, { sealed: 1, iv: iv.buffer, ciphertext })
                        const oauth = new SealedMcpOAuthProvider(storage, "user", "https://example.test", {
                          keys: async () => {
                            await storage.delete(disappearing)
                            return [current, previous]
                          }
                        })
                        oauth.serverId = "old"
                        oauth.clientId = "disconnected"
                        const stayedDisconnected = (await oauth.tokens()) === undefined
                const first = await verifyMcpTokenRotation(storage, "user", [current, previous])
                const verified = await verifyMcpTokenRotation(storage, "user", [current])
                const other = await storage.get("/other-user/isolate/client/token")

                        return Response.json({ first, verified, stayedDisconnected, otherUntouched: other?.sealed === undefined })
              }
            }

            export default { fetch(request, env) { return env.FIXTURE.getByName("hub").fetch(request) } }
          `,
              },
            },
          },
          exports: { Fixture: { type: "durable-object", storage: "sqlite" } },
          env: {
            FIXTURE: {
              type: "durable-object",
              worker: "mcp-rotation-fixture",
              exportName: "Fixture",
            },
          },
        },
      },
    ],
  })

  try {
    const worker = await mf.getWorker("mcp-rotation-fixture")
    const response = await worker.fetch(FIXTURE.origin)

    assert.equal(response.status, 200, await response.clone().text())
    assert.deepEqual(await response.json(), {
      first: { current: 0, resealed: 2, unverified: 1 },
      verified: { current: 2, resealed: 0, unverified: 1 },
      stayedDisconnected: true,
      otherUntouched: true,
    })
  } finally {
    await mf.dispose()
  }
}

/** Checks recovery through the authenticated Worker and verifies each persisted SQL seal. */
export async function checkCredentialRotation(directory: string) {
  const runtime = await startWorker(
    directory,
    undefined,
    undefined,
    undefined,
    false,
    false,
    false,
    undefined,
    PREVIOUS,
  )
  const { mf, worker, db, outbound } = runtime

  try {
    const path = `${FIXTURE.origin}/api/v1/account/credential-rotation`
    const token = await seedOwnerSession(db, {
      userId: USER,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const origin = { Origin: FIXTURE.origin }
    const headers = { ...origin, Authorization: `Bearer ${token}` }
    const anonymous = await worker.fetch(path, { method: "POST", headers: origin })

    assert.equal(anonymous.status, 401)

    const initial = await worker.fetch(path, { method: "POST", headers })

    assert.equal(initial.status, 200)
    await initial.text()

    const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
      name: USER,
    })
    const old = await deriveUserKey(PREVIOUS, USER)
    const current = await deriveUserKey(CURRENT, USER)
    const api = await seal(old, API_KEY, "api_keys:openai")
    const profile = await seal(old, PROFILE, "browser_sites:example.test")
    const custom = await seal(old, API_KEY, "custom_provider")
    const grant = await seal(old, GRANT, "mcp_grants:native:test")

    await storage.exec(
      `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at)
       VALUES ('openai', ?, ?, '0101', 11), ('typesafe', x'0102', x'03', '0202', 12)`,
      api.ciphertext,
      api.iv,
    )
    await storage.exec(
      `INSERT INTO browser_sites (site, ciphertext, iv, saved_by_bot, saved_at, refreshed_at)
       VALUES ('example.test', ?, ?, 1, 13, 14)`,
      profile.ciphertext,
      profile.iv,
    )
    await storage.exec(
      `INSERT INTO custom_provider (id, base_url, model, ciphertext, iv, last4, added_at)
       VALUES (1, 'https://provider.example.test', 'example-model', ?, ?, '0303', 15)`,
      custom.ciphertext,
      custom.iv,
    )
    await storage.exec(
      `INSERT INTO mcp_grants (server_id, issuer, ciphertext, iv, expires_at)
       VALUES ('native:test', 'google', ?, ?, 50), ('native:pending', 'google', NULL, NULL, NULL),
              ('native:broken', 'google', NULL, NULL, 50)`,
      grant.ciphertext,
      grant.iv,
    )

    const verify = async () => {
      const response = await worker.fetch(path, { method: "POST", headers })

      assert.equal(response.status, 200)
      assert.equal(response.headers.get("Cache-Control"), "private, no-store")

      return RotationReport.parse(await response.json())
    }
    const latest = await verify()

    assert.equal(latest.previousKeyConfigured, true)
    const resealed = { current: 0, resealed: 1, unverified: 0 }

    assert.deepEqual(latest.families, {
      apiKeys: { ...resealed, unverified: 1 },
      browserProfiles: resealed,
      customProvider: resealed,
      nativeMcpGrants: { ...resealed, unverified: 1 },
      mcpOAuthTokens: { current: 0, resealed: 0, unverified: 0 },
    })

    const openStored = async (table: string, filter: string, context: string) => {
      const [row] = await storage.exec(
        `SELECT hex(ciphertext) AS ciphertext, hex(iv) AS iv FROM ${table} WHERE ${filter}`,
      )
      const parsed = BlobRow.parse(row)
      const last = {
        ciphertext: Uint8Array.from(Buffer.from(parsed.ciphertext, "hex")).buffer,
        iv: Uint8Array.from(Buffer.from(parsed.iv, "hex")).buffer,
      }

      return open(current, last, context)
    }

    assert.equal(await openStored("api_keys", "provider = 'openai'", "api_keys:openai"), API_KEY)
    assert.equal(await openStored("browser_sites", "1", "browser_sites:example.test"), PROFILE)
    assert.equal(await openStored("custom_provider", "id = 1", "custom_provider"), API_KEY)
    assert.equal(
      await openStored("mcp_grants", "server_id = 'native:test'", "mcp_grants:native:test"),
      GRANT,
    )
    const broken = await storage.exec(
      "SELECT hex(ciphertext) AS data, added_at FROM api_keys WHERE provider = 'typesafe'",
    )

    assert.deepEqual(broken, [{ data: "0102", added_at: 12 }])

    const connected = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${USER}`, {
      headers: { ...headers, Upgrade: "websocket" },
    })
    const socket = connected.webSocket

    assert.equal(connected.status, 101)
    assert.ok(socket)
    socket.accept()
    let botId: number

    try {
      const replaced = await callSocket(socket, crypto.randomUUID(), "setApiKey", [
        { provider: "typesafe", key: REPLACEMENT },
      ])

      assert.equal(replaced.success, true)
      const created = await callSocket(socket, crypto.randomUUID(), "createBot", [
        {
          name: "Rotation fixture",
          role: "",
          avatar: { kind: "orb", preset: "working-1", finish: "stock" },
        },
      ])

      assert.equal(created.success, true)
      botId = z.object({ id: z.int().positive() }).parse(created.result).id
    } finally {
      socket.close()
    }

    await checkBotRotation(runtime, botId, token)
    await storage.exec("DELETE FROM mcp_grants WHERE server_id = 'native:broken'")

    const recovered = await verify()
    const reopened = { current: 1, resealed: 0, unverified: 0 }

    assert.deepEqual(recovered.families, {
      apiKeys: { ...reopened, current: 2 },
      browserProfiles: reopened,
      customProvider: reopened,
      nativeMcpGrants: reopened,
      mcpOAuthTokens: { current: 0, resealed: 0, unverified: 0 },
    })
    assert.equal(
      await openStored("api_keys", "provider = 'typesafe'", "api_keys:typesafe"),
      REPLACEMENT,
    )
    assert.deepEqual(outbound, [])
  } finally {
    await mf.dispose()
  }

  await checkSdkTokenRotation()
  console.log("PASS credential rotation reports unreadable rows and verifies owner recovery")
}
