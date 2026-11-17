import { Miniflare, Response as RuntimeResponse } from "miniflare"

import { buildWorker } from "./build"

/** Synthetic, test-only account configuration; no inherited environment or service secrets. */
export const FIXTURE = {
  origin: "https://localhost",
  email: "owner@example.test",
  password: "local-smoke-password-never-used-elsewhere",
  setupCode: "local-smoke-owner-setup-code-32-characters",
  worker: "vex-runtime-smoke",
} as const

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
            BETTER_AUTH_URL: { type: "text", value: FIXTURE.origin },
            BETTER_AUTH_SECRET: {
              type: "text",
              value: "local-smoke-auth-secret-never-a-service-credential",
            },
            OWNER_EMAIL: { type: "text", value: FIXTURE.email },
            OWNER_SETUP_CODE: { type: "text", value: FIXTURE.setupCode },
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

    for (const migration of ["0000_init.sql", "0001_bot-templates.sql", "0002_usage-caps.sql"]) {
      const migrationSql = await Bun.file(
        new URL(`../../../../packages/server/migrations/${migration}`, import.meta.url),
      ).text()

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
