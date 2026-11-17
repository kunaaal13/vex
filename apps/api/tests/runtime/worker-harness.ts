import { fileURLToPath } from "node:url"

import { Miniflare, Response as RuntimeResponse } from "miniflare"

import { buildWorker } from "./build"

/** Synthetic, test-only account configuration; no inherited environment or service secrets. */
export const FIXTURE = {
  origin: "https://localhost",
  email: "owner@example.test",
  /** The bearer token the seeded WorkOS session answers to: 43 URL-safe characters. */
  token: "smoke-session-token-0123456789abcdefghijklmn",
  worker: "vex-runtime-smoke",
} as const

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

/** Starts the actual Worker with local storage and a deny-all outbound fetch capability. */
export async function startWorker(directory: string) {
  const source = await buildWorker(directory)
  const outbound: string[] = []
  const backgroundErrors: Error[] = []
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
          compatibilityFlags: ["nodejs_compat"],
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
            // Synthetic WorkOS settings: no request here reaches WorkOS, and one that tried
            // would fail on the rejected outbound fetch.
            WORKOS_CLIENT_ID: { type: "text", value: "client_smoke_never_a_credential" },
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
            handler(request) {
              outbound.push(new URL(request.url).origin)

              return new RuntimeResponse("External network forbidden in runtime smoke", {
                status: 502,
              })
            },
          },
        },
      },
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
