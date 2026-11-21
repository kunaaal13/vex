import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

import type { JsonValue } from "@vex/core/utils/json"
import { Miniflare, Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

const WORKER = "vault-fixture"
const ORIGIN = "https://vault.internal"
const CONTROL = Buffer.alloc(32, 1).toString("base64url")
const INFERENCE = Buffer.alloc(32, 2).toString("base64url")
const MASTER = Buffer.alloc(32, 3).toString("base64")
const KEY = "fixture-opencode-key-never-a-real-key"
const NEXT_KEY = "fixture-opencode-key-replacement"
const ACCOUNT = "account-a"
const OTHER_ACCOUNT = "account-b"
const DESTINATION = "https://opencode.ai/inference/go/openai/v1/chat/completions"
const GRANT = z.object({ id: z.uuid(), token: z.string(), expiresAt: z.number() })
const REVIEW = { system: "Review the diff", prompt: "Synthetic diff" }
const Outbound = z.strictObject({
  model: z.literal("hy4-flash-free"),
  messages: z.tuple([
    z.strictObject({ role: z.literal("system"), content: z.literal(REVIEW.system) }),
    z.strictObject({ role: z.literal("user"), content: z.literal(REVIEW.prompt) }),
  ]),
  max_tokens: z.literal(2400),
  stream: z.literal(false),
})

const bundle = await Bun.build({
  entrypoints: [join(import.meta.dir, "../src/entry.ts")],
  target: "browser",
  format: "esm",
  external: ["cloudflare:*"],
})
const source = bundle.outputs[0]

if (!source) throw new AggregateError(bundle.logs, "Cannot build the vault fixture")

const script = await source.text()
const directory = await mkdtemp(join(tmpdir(), "vex-vault-"))
const unexpected: string[] = []
const errors: Error[] = []
let providerCalls = 0
let providerResult: "success" | "redirect" = "success"
let expectedKey = KEY

function callerWorker(name: string, entrypoint: string, token: string) {
  return {
    config: {
      name,
      compatibilityDate: "2026-11-04",
      manifest: {
        mainModule: "caller.js",
        modules: {
          "caller.js": {
            type: "esm",
            contents: `export default {
              fetch(request, env) {
                const copy = new Request(request)
                copy.headers.set("Authorization", "Bearer " + env.TOKEN)
                return env.VAULT.fetch(copy)
              }
            }`,
          },
        },
      },
      env: {
        VAULT: { type: "worker", worker: WORKER, exportName: entrypoint },
        TOKEN: { type: "text", value: token },
      },
    },
  } as const
}

async function start(inferenceOrigin = "") {
  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    cf: false,
    enableDevRegistry: false,
    resourcePersistencePath: directory,
    handleUncaughtError: (error) => errors.push(error),
    workers: [
      {
        config: {
          name: WORKER,
          compatibilityDate: "2026-11-04",
          compatibilityFlags: ["global_fetch_strictly_public"],
          manifest: {
            mainModule: "vault.js",
            modules: { "vault.js": { type: "esm", contents: script } },
          },
          exports: {
            VaultControl: { type: "worker" },
            VaultInference: { type: "worker" },
            VaultAccount: { type: "durable-object", storage: "sqlite" },
          },
          env: {
            ACCOUNTS: { type: "durable-object", worker: WORKER, exportName: "VaultAccount" },
            VAULT_CONTROL_TOKEN: { type: "text", value: CONTROL },
            VAULT_INFERENCE_TOKEN: { type: "text", value: INFERENCE },
            VAULT_INFERENCE_ORIGIN: { type: "text", value: inferenceOrigin },
            VAULT_SEAL_KEY: { type: "text", value: MASTER },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            async handler(request) {
              if (request.url !== DESTINATION) {
                unexpected.push(new URL(request.url).origin)

                return new RuntimeResponse(null, { status: 502 })
              }

              providerCalls++
              assert.equal(request.method, "POST")
              assert.equal(request.headers.get("Authorization"), "Bearer " + expectedKey)
              assert.equal(request.headers.get("X-Vex-Vault-Grant"), null)
              assert.equal(request.headers.get("X-Vex-Account"), null)
              Outbound.parse(await request.json())

              if (providerResult === "redirect")
                return new RuntimeResponse(null, {
                  status: 307,
                  headers: { Location: "https://redirect.invalid/" },
                })

              const text =
                "Review done " + expectedKey + " " + Buffer.from(expectedKey).toString("base64")

              return RuntimeResponse.json({ choices: [{ message: { content: text } }] })
            },
          },
        },
      },
      callerWorker("vault-controller", "VaultControl", CONTROL),
      callerWorker("vault-application", "VaultInference", INFERENCE),
      callerWorker("vault-wrong-authority", "VaultControl", INFERENCE),
    ],
  })

  return {
    mf,
    pub: await mf.getWorker(WORKER),
    control: await mf.getWorker("vault-controller"),
    app: await mf.getWorker("vault-application"),
    wrongAuthority: await mf.getWorker("vault-wrong-authority"),
  }
}

type Runtime = Awaited<ReturnType<typeof start>>
type Caller = Runtime["app"]

function send(
  caller: Caller,
  pathname: string,
  method: string,
  data: JsonValue | null = null,
  account = ACCOUNT,
  token?: string,
  authority?: string,
) {
  const headers: Record<string, string> = {
    "X-Vex-Account": account,
    "Content-Type": "application/json",
  }

  if (token) headers["X-Vex-Vault-Grant"] = token

  if (authority) headers.Authorization = "Bearer " + authority

  return caller.fetch(ORIGIN + pathname, {
    method,
    headers,
    body: data ? JSON.stringify(data) : null,
  })
}

async function issue(runtime: Runtime, uses = 1, ttlSeconds = 900) {
  const response = await send(runtime.control, "/v1/grants", "POST", {
    provider: "opencode-go",
    operation: "review",
    uses,
    ttlSeconds,
  })

  assert.equal(response.status, 201)
  assert.equal(response.headers.get("Cache-Control"), "no-store")

  return GRANT.parse(await response.json())
}

function infer(runtime: Runtime, token: string, account = ACCOUNT) {
  return send(runtime.app, "/v1/review", "POST", REVIEW, account, token)
}

let runtime: Runtime | null = null

try {
  runtime = await start()
  const current = runtime

  assert.equal((await send(current.pub, "/v1/grants", "POST", {})).status, 404)
  assert.equal((await send(current.app, "/v1/keys/opencode-go", "PUT", { key: KEY })).status, 404)
  assert.equal((await send(current.app, "/v1/keys/opencode-go", "GET")).status, 404)
  assert.equal((await send(current.app, "/v1/grants", "POST", {})).status, 404)
  assert.equal(
    (await send(current.wrongAuthority, "/v1/keys/opencode-go", "PUT", { key: KEY })).status,
    401,
  )
  assert.equal(
    (await send(current.control, "/v1/keys/opencode-go", "PUT", { key: KEY })).status,
    204,
  )
  assert.equal((await send(current.control, "/v1/keys/opencode-go", "GET")).status, 404)
  assert.equal(
    (
      await send(current.control, "/v1/grants", "POST", {
        provider: "opencode-go",
        operation: "review",
        uses: 10,
        ttlSeconds: 900,
      })
    ).status,
    400,
  )

  const bounded = await issue(current, 2)

  assert.equal(
    (await send(current.pub, "/v1/review", "POST", REVIEW, ACCOUNT, bounded.token, INFERENCE))
      .status,
    404,
  )
  assert.equal((await infer(current, bounded.token, OTHER_ACCOUNT)).status, 403)
  assert.equal(
    (
      await send(
        current.app,
        "/v1/review",
        "POST",
        { ...REVIEW, url: "https://redirect.invalid" },
        ACCOUNT,
        bounded.token,
      )
    ).status,
    400,
  )
  assert.equal((await send(current.app, "/v1/grants/" + bounded.id, "DELETE")).status, 404)
  assert.equal(providerCalls, 0)

  const calls = await Promise.all(Array.from({ length: 5 }, () => infer(current, bounded.token)))

  assert.deepEqual(
    calls.map((response) => response.status).toSorted((a, b) => a - b),
    [200, 200, 403, 403, 403],
  )
  assert.equal(providerCalls, 2)

  for (const response of calls) {
    if (response.status === 200) {
      const result = z.strictObject({ text: z.string() }).parse(await response.json())

      assert.equal(result.text, "Review done [redacted] [redacted]")
    }
  }

  const revoked = await issue(current)

  assert.equal((await send(current.control, "/v1/grants/" + revoked.id, "DELETE")).status, 204)
  assert.equal((await infer(current, revoked.token)).status, 403)

  const expired = await issue(current, 1, 1)

  await sleep(Math.max(0, expired.expiresAt - Date.now()) + 5)
  assert.equal((await infer(current, expired.token)).status, 403)

  const stale = await issue(current)

  assert.equal(
    (await send(current.control, "/v1/keys/opencode-go", "PUT", { key: NEXT_KEY })).status,
    204,
  )
  expectedKey = NEXT_KEY
  assert.equal((await infer(current, stale.token)).status, 403)

  const persists = await issue(current, 2)

  providerResult = "redirect"
  assert.equal((await infer(current, persists.token)).status, 502)
  assert.equal(providerCalls, 3)
  assert.deepEqual(unexpected, [])

  await current.mf.dispose()
  runtime = null
  runtime = await start(ORIGIN)
  providerResult = "success"
  assert.equal((await infer(runtime, persists.token)).status, 200)
  assert.equal((await infer(runtime, persists.token)).status, 403)
  assert.equal(providerCalls, 4)

  const relay = await issue(runtime)

  assert.equal(
    (
      await send(
        runtime.pub,
        "/v1/keys/opencode-go",
        "PUT",
        { key: KEY },
        ACCOUNT,
        undefined,
        CONTROL,
      )
    ).status,
    404,
  )
  assert.equal(
    (await send(runtime.pub, "/v1/review", "POST", REVIEW, ACCOUNT, relay.token)).status,
    401,
  )
  assert.equal(
    (await send(runtime.pub, "/v1/review", "POST", REVIEW, ACCOUNT, relay.token, INFERENCE)).status,
    200,
  )
  assert.equal(providerCalls, 5)

  const removed = await issue(runtime)

  assert.equal((await send(runtime.control, "/v1/keys/opencode-go", "DELETE")).status, 204)
  assert.equal((await infer(runtime, removed.token)).status, 403)
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  console.log("PASS vault authority, concurrent budgets, expiry, revocation and provider isolation")
} finally {
  await runtime?.mf.dispose()
  await rm(directory, { recursive: true, force: true })
}
