/**
 * Sends one authenticated turn through the local Worker and its remote Workers AI binding.
 * Run from apps/api with CLOUDFLARE_ACCOUNT_ID set to an authorized account with inference quota.
 * Pass --preflight to check local session admission without making an inference request.
 */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import type { JsonValue } from "@vex/core/utils/json"
import { z } from "zod"

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID
const preflight = process.argv.includes("--preflight")

if (!preflight && !accountId) throw new Error("Set CLOUDFLARE_ACCOUNT_ID before calling Workers AI")

const userId = "user_live_smoke"
const email = "owner@example.test"
const token = randomBytes(32).toString("base64url")
const tokenHash = createHash("sha256").update(token).digest("base64url")
const model = "@cf/openai/gpt-oss-20b"
const scratch = await mkdtemp(join(tmpdir(), "vex-live-turn-"))
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CLOUDFLARE_ACCOUNT_ID: accountId,
  CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
}
const sockets = new Set<WebSocket>()
const logs: string[] = []
const ports = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) })
const port = ports.port

await ports.stop(true)

const origin = `http://127.0.0.1:${port}`
const envFile = join(scratch, "live.env")
const local = [
  "--config",
  "./wrangler.jsonc",
  "--persist-to",
  join(scratch, "state"),
  "--env-file",
  envFile,
]
const fetchSession = (credential?: string) =>
  fetch(`${origin}/api/v1/session`, {
    headers: credential ? { Authorization: `Bearer ${credential}`, Origin: origin } : {},
    signal: AbortSignal.timeout(1_000),
  })

const RpcReply = z.object({
  type: z.literal("rpc"),
  id: z.string(),
  success: z.boolean(),
  result: z.json().optional(),
  error: z.string().optional(),
})

async function rpc<T>(
  socket: WebSocket,
  method: string,
  schema: z.ZodType<T>,
  args: JsonValue[] = [],
): Promise<T> {
  const id = crypto.randomUUID()
  const pending = Promise.withResolvers<T>()
  const listener = (event: MessageEvent) => {
    const reply = RpcReply.safeParse(JSON.parse(String(event.data)))

    if (!reply.success || reply.data.id !== id) return

    if (reply.data.success) {
      const parsed = schema.safeParse(reply.data.result)

      if (parsed.success) pending.resolve(parsed.data)
      else pending.reject(parsed.error)
    } else {
      pending.reject(new Error(`${method}: ${reply.data.error ?? "Request failed"}`))
    }
  }
  const timeout = setTimeout(() => pending.reject(new Error(`${method} did not answer`)), 12_000)

  socket.addEventListener("message", listener)
  socket.send(JSON.stringify({ type: "rpc", id, method, args }))

  try {
    return await pending.promise
  } finally {
    clearTimeout(timeout)
    socket.removeEventListener("message", listener)
  }
}

// SAFETY: this command runs under Bun, whose WebSocket constructor accepts request headers.
const LiveWebSocket = WebSocket as typeof WebSocket & {
  new (url: string, options: { headers: Record<string, string> }): WebSocket
}

async function connect(path: string): Promise<WebSocket> {
  const opened = Promise.withResolvers<void>()
  const socket = new LiveWebSocket(`ws://127.0.0.1:${port}/agents/${path}`, {
    headers: { Authorization: `Bearer ${token}`, Origin: origin },
  })
  const timeout = setTimeout(() => opened.reject(new Error("WebSocket did not open")), 10_000)

  sockets.add(socket)
  socket.addEventListener("open", () => opened.resolve(), { once: true })
  socket.addEventListener("error", () => opened.reject(new Error("WebSocket failed")), {
    once: true,
  })

  try {
    await opened.promise

    return socket
  } finally {
    clearTimeout(timeout)
  }
}

function runWrangler(args: string[], description: string) {
  const result = Bun.spawnSync(["bunx", "--no-install", "wrangler", ...args, ...local], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  })

  if (result.exitCode !== 0) throw new Error(`${description} failed: ${result.stderr.toString()}`)
}

try {
  await writeFile(envFile, "")
  runWrangler(["d1", "migrations", "apply", "vex-core", "--local"], "Local D1 migrations")
  const expiry = Date.now() + 30 * 60_000
  const seed = join(scratch, "owner.sql")

  await writeFile(
    seed,
    `insert into user (id, name, email, workos_user_id, email_verified)
       values ('${userId}', 'Inference smoke', '${email}', '${userId}', 1);
     insert into user_roles (user_id, role) values ('${userId}', 'owner');
     insert into workos_sessions
       (token_hash,user_id,workos_session_id,sealed_session,access_expires_at,expires_at)
       values ('${tokenHash}','${userId}','session_live_smoke','local_fixture',${expiry},${expiry});`,
  )
  runWrangler(["d1", "execute", "vex-core", "--local", "--file", seed], "Local WorkOS session seed")

  const server = Bun.spawn(
    [
      "bunx",
      "--no-install",
      "wrangler",
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--var",
      `VEX_ORIGIN:${origin}`,
      "MASTER_KEY:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      "--infer-origin-from-routes=false",
      "--enable-containers=false",
      ...(preflight ? ["--local"] : []),
      ...local,
    ],
    { env, stdout: "pipe", stderr: "pipe", detached: true },
  )

  const stopServer = async () => {
    if (server.exitCode === null) {
      try {
        process.kill(-server.pid, "SIGTERM")
      } catch {
        server.kill()
      }
    }

    await server.exited
  }

  const output = Promise.all([
    new Response(server.stdout).text().then((out) => logs.push(out.trim())),
    new Response(server.stderr).text().then((out) => logs.push(out.trim())),
  ])

  try {
    const started = Date.now()

    for (;;) {
      const response = await fetchSession().catch(() => null)

      if (response?.status === 401) break

      if (server.exitCode !== null) throw new Error("Wrangler dev exited early")

      if (Date.now() - started > 45_000) throw new Error("Wrangler dev did not start")

      await Bun.sleep(250)
    }

    const session = await fetchSession(token)

    assert.equal(session.status, 200, await session.clone().text())
    assert.equal(z.object({ id: z.string() }).parse(await session.json()).id, userId)
    const hub = await connect(`user-hub/${userId}`)
    const bots = await rpc(hub, "listBots", z.array(z.object({ id: z.int(), kind: z.string() })))
    const vector = bots.find((bot) => bot.kind === "vector")

    assert.ok(vector, "The fresh account has no Vector bot")

    if (preflight) {
      console.log("PASS local WorkOS session and authenticated WebSocket without inference")
    } else {
      await rpc(hub, "updateBot", z.json().optional(), [
        { botId: vector.id, engineId: "workers-ai", model },
      ])

      const chat = await connect(`bot-agent/${userId}:${vector.id}`)
      const { id: threadId } = await rpc(chat, "createThread", z.object({ id: z.int() }))
      const { turnId } = await rpc(chat, "send", z.object({ turnId: z.int() }), [
        { threadId, clientId: crypto.randomUUID(), text: "Reply with the word Ready." },
      ])
      const deadline = Date.now() + 75_000
      let reply = ""

      while (Date.now() < deadline) {
        const replay = await rpc(chat, "subscribe", ThreadReplay, [{ threadId, fromSeq: 0 }])
        const events = replay.events.flatMap((record) =>
          record.turnId === turnId ? [record.event] : [],
        )
        const error = events.find((event) => event.type === "error")

        if (error) throw new Error(error.message)

        if (events.some((event) => event.type === "done")) {
          assert.ok(
            events.some((event) => event.type === "usage"),
            "The turn has no model usage",
          )
          reply = events.map((event) => (event.type === "text" ? event.delta : "")).join("")
          break
        }

        await Bun.sleep(250)
      }

      assert.ok(reply.trim(), "The live turn did not return a reply")
      assert.doesNotMatch(reply, /<think>|<\||\[INST\]|<tool_call>/u)
      console.log(`PASS a streamed Workers AI reply from ${model}`)
    }
  } finally {
    for (const socket of sockets) socket.close(1000, "Live check finished")

    await stopServer()
    await output
  }
} catch (cause) {
  console.error(logs.join("\n").slice(-2400))

  throw cause
} finally {
  await rm(scratch, { recursive: true, force: true })
}
