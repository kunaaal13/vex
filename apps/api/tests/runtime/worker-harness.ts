import { fileURLToPath } from "node:url"

import {
  Miniflare,
  type MiniflareOptions,
  type MiniflareWorkerConfig,
  type Request as RuntimeRequest,
  Response as RuntimeResponse,
} from "miniflare"

import { buildWorker } from "./build"

/** Synthetic, test-only account configuration; no inherited environment or service secrets. */
export const FIXTURE = {
  origin: "https://localhost",
  email: "owner@example.test",
  /** The bearer token the seeded WorkOS session answers to: 43 URL-safe characters. */
  token: "smoke-session-token-0123456789abcdefghijklmn",
  worker: "vex-runtime-smoke",
  workosClient: "client_smoke_never_a_credential",
  workosWebhookSecret: "local-smoke-webhook-secret-never-a-credential",
} as const

interface BuyerProviders {
  plan: string
  reply: string
  composioKey?: string
  tinyfishKey?: string
  exaKey?: string
  instaboxKey?: string
  /** Full source for the local model Worker when a fixture must emit tool calls. */
  modelScript?: string
  respond(request: RuntimeRequest): Promise<RuntimeResponse | null>
}

/** Hashes a bearer token the way the Worker does, so a seeded session answers to it. */
export async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))

  return Buffer.from(digest).toString("base64url")
}

/**
 * Seeds the owner account and a live WorkOS-backed session in local D1, so authenticated checks
 * run without reaching WorkOS. The sealed session is never refreshed inside its access window.
 * Returns the bearer token the session answers to.
 */
export async function seedOwnerSession(
  db: D1Database,
  options: { userId: string; email: string; token: string },
): Promise<string> {
  const now = Date.now()

  await db.batch([
    db
      .prepare(
        "insert into user (id, name, email, workos_user_id, email_verified) values (?, ?, ?, ?, 1)",
      )
      .bind(options.userId, "Runtime owner", options.email, options.userId),
    db.prepare("insert into user_roles (user_id, role) values (?, 'owner')").bind(options.userId),
    db
      .prepare(
        "insert into workos_sessions (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at) values (?, ?, ?, ?, ?, ?)",
      )
      .bind(
        await tokenHash(options.token),
        options.userId,
        "session_smoke",
        "sealed_smoke",
        now + 60 * 60 * 1000,
        now + 7 * 24 * 60 * 60 * 1000,
      ),
  ])

  return options.token
}

/** Starts the actual Worker with local storage and no external network access. */
export async function startWorker(
  directory: string,
  buyer?: BuyerProviders,
  provider?: (request: RuntimeRequest) => Promise<RuntimeResponse | null>,
  webPush?: { publicKey: string; privateKey: string },
  usageHistory = false,
  accountUsage = false,
) {
  const source = await buildWorker(directory)
  const outbound: string[] = []
  const backgroundErrors: Error[] = []
  const providers: NonNullable<MiniflareWorkerConfig["env"]> = {
    WHOP_API_KEY: { type: "text", value: "fixture-whop-key" },
    WHOP_PLAN_ID: { type: "text", value: buyer?.plan ?? "plan_unconfigured_fixture" },
  }

  if (buyer?.composioKey) providers.COMPOSIO_API_KEY = { type: "text", value: buyer.composioKey }

  if (buyer?.tinyfishKey) providers.TINYFISH_API_KEY = { type: "text", value: buyer.tinyfishKey }

  if (buyer?.exaKey) providers.EXA_API_KEY = { type: "text", value: buyer.exaKey }

  if (buyer?.instaboxKey) {
    providers.INSTABOX_API_KEY = { type: "text", value: buyer.instaboxKey }
    providers.VEX_MANAGED_COMPUTERS_ENABLED = { type: "text", value: "true" }
  }

  if (webPush) {
    providers.VAPID_PUBLIC_KEY = { type: "text", value: webPush.publicKey }
    providers.VAPID_PRIVATE_KEY = { type: "text", value: webPush.privateKey }
  }

  if (usageHistory) {
    providers.USAGE_HISTORY_SHARDS = {
      type: "text",
      value: "USAGE_HISTORY_D1_B,USAGE_HISTORY_D1_A",
    }
    providers.USAGE_HISTORY_D1_A = { type: "d1", id: "usage-history-a" }
    providers.USAGE_HISTORY_D1_B = { type: "d1", id: "usage-history-b" }
  }

  if (accountUsage) {
    providers.ACCOUNT_USAGE_SHARDS = { type: "text", value: "ACCOUNT_USAGE_D1_001" }
    providers.ACCOUNT_USAGE_D1_001 = { type: "d1", id: "account-usage-001" }
  }

  const flags = ["nodejs_compat", "global_fetch_strictly_public"]
  const modelWorkers: NonNullable<MiniflareOptions["workers"]> = []

  if (buyer) {
    providers.WHOP_WORKOS_INVITER_ID = { type: "text", value: "user_fixture_billing_issuer" }
    providers.AI = { type: "worker", worker: "buyer-model", exportName: "Model" }

    // The model fixture is a service binding, so it receives the turn's signal by RPC.
    flags.push("enable_abortsignal_rpc")

    modelWorkers.push({
      config: {
        name: "buyer-model",
        compatibilityDate: "2026-11-04",
        compatibilityFlags: ["enable_abortsignal_rpc"],
        manifest: {
          mainModule: "model.js",
          modules: {
            "model.js": {
              type: "esm",
              contents:
                buyer.modelScript ??
                `import { WorkerEntrypoint } from "cloudflare:workers"
                export class Model extends WorkerEntrypoint {
                  models() { return [] }
                  run() {
                    return Response.json({ choices: [{ message: { content: ${JSON.stringify(buyer.reply)} },
                      finish_reason: "stop" }] })
                  }
                }`,
            },
          },
        },
      },
    })
  }

  const mf = new Miniflare({
    host: "127.0.0.1",
    port: 0,
    https: false,
    cf: false,
    enableDevRegistry: false,
    resourcePersistencePath: directory,
    unsafeInspectDurableObjects: true,
    handleUncaughtError: (error) => backgroundErrors.push(error),
    workers: [
      {
        config: {
          name: FIXTURE.worker,
          compatibilityDate: "2026-11-04",
          compatibilityFlags: flags,
          manifest: {
            mainModule: "index.js",
            modules: { "index.js": { type: "esm", contents: source } },
          },
          exports: {
            UserHub: { type: "durable-object", storage: "sqlite" },
            BotAgent: { type: "durable-object", storage: "sqlite" },
            RoomAgent: { type: "durable-object", storage: "sqlite" },
            RunnerHub: { type: "durable-object", storage: "sqlite" },
            Sandbox: { type: "durable-object", storage: "sqlite" },
          },
          env: {
            ...providers,
            DB: { type: "d1", id: "smoke-db" },
            OAUTH_KV: { type: "kv", id: "smoke-oauth" },
            BLOBS: { type: "r2", name: "smoke-blobs" },
            USER_HUB: { type: "durable-object", worker: FIXTURE.worker, exportName: "UserHub" },
            BOT_AGENT: { type: "durable-object", worker: FIXTURE.worker, exportName: "BotAgent" },
            ROOM_AGENT: { type: "durable-object", worker: FIXTURE.worker, exportName: "RoomAgent" },
            RUNNER_HUB: { type: "durable-object", worker: FIXTURE.worker, exportName: "RunnerHub" },
            SANDBOX: { type: "durable-object", worker: FIXTURE.worker, exportName: "Sandbox" },
            VEX_ORIGIN: { type: "text", value: FIXTURE.origin },
            OWNER_EMAIL: { type: "text", value: FIXTURE.email },
            GATEWAY_SECRET: { type: "text", value: "local-smoke-gateway-never-a-credential" },
            WORKOS_WEBHOOK_SECRET: { type: "text", value: FIXTURE.workosWebhookSecret },
            WORKOS_CLIENT_ID: { type: "text", value: FIXTURE.workosClient },
            WORKOS_API_KEY: { type: "text", value: "sk_test_smoke_never_a_credential" },
            WORKOS_COOKIE_PASSWORD: {
              type: "text",
              value: "local-smoke-cookie-password-never-a-credential",
            },
            MASTER_KEY: { type: "text", value: Buffer.alloc(32, 7).toString("base64") },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            async handler(request) {
              const custom = await provider?.(request)

              if (custom) return custom

              const response = await buyer?.respond(request)

              if (response) return response

              outbound.push(new URL(request.url).origin)

              return new RuntimeResponse("External network forbidden in runtime smoke", {
                status: 502,
              })
            },
          },
        },
      },
      {
        config: {
          name: "attachment-collector-fixture",
          compatibilityDate: "2026-11-04",
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: `export default { async fetch(request, env) {
                  const name = new URL(request.url).searchParams.get("name")
                  const agent = env.BOT_AGENT.getByName(name)
                  if (new URL(request.url).searchParams.has("start")) {
                    await agent.fetch("https://localhost/")
                  }
                  return Response.json(await agent.attachmentIds())
                } }`,
              },
            },
          },
          env: {
            BOT_AGENT: { type: "durable-object", worker: FIXTURE.worker, exportName: "BotAgent" },
          },
        },
      },
      ...modelWorkers,
    ],
  })

  try {
    const db = await mf.getD1Database("DB")

    const migrations = fileURLToPath(
      new URL("../../../../packages/server/migrations/", import.meta.url),
    )
    const names = (await Array.fromAsync(new Bun.Glob("*.sql").scan(migrations))).sort()

    for (const migration of names) {
      const migrationSql = await Bun.file(`${migrations}${migration}`).text()

      for (const statement of migrationSql.split("--> statement-breakpoint")) {
        if (statement.trim()) await db.prepare(statement).run()
      }
    }

    const worker = await mf.getWorker(FIXTURE.worker)

    return { mf, worker, db, outbound, backgroundErrors }
  } catch (cause) {
    await mf.dispose()

    throw cause
  }
}
