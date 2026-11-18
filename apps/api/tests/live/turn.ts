/**
 * Live model check: real turns against the real Workers AI binding, through apps/api under
 * `wrangler dev`. Prints the events of each turn and fails on the two defects a turn must never
 * show.
 *
 * 1. A reply carries no chat-template markers, and a turn asked to use a tool emits one.
 * 2. A bot pointed at a model Vex cannot drive fails loudly, with no reply text.
 * 3. A supported model saved with a reasoning level still runs.
 *
 * Run from apps/api with a Cloudflare login that can reach the account's AI binding:
 *
 *   CLOUDFLARE_ACCOUNT_ID=<id> bun run test:live
 *
 * Headless: it starts and stops its own dev server on a free loopback port, with a temporary D1
 * and Durable Object store, and needs no desktop app. Inference goes to the given account.
 */
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

const OWNER = {
  email: "owner@example.test",
  password: "local-live-check-password",
  setupCode: "local-live-check-owner-setup-code-32-chars",
}
/** What a chat template leaves in the text when the model is not driven as a chat model. */
const TEMPLATE_MARKERS = [
  "<think>",
  "</think>",
  "<|im_start|>",
  "<|im_end|>",
  "<|start_header_id|>",
  "<|eot_id|>",
  "<|start|>",
  "<|channel|>",
  "<start_of_turn>",
  "[INST]",
  "<tool_call>",
]
const TOOL_PROMPT =
  "Use the memory_read tool to read MEMORY.md, then tell me in one sentence what it says."
const WORKING_MODEL = "@cf/openai/gpt-oss-120b"
/** A supported model the picker offers with reasoning levels; the level is not a catalog id. */
const LEVELED_MODEL = "@cf/zai-org/glm-5.2[high]"
const REFUSED_MODEL = "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID

if (!accountId)
  throw new Error("Set CLOUDFLARE_ACCOUNT_ID to the account that holds the AI binding")

// Wrangler loads .dev.vars over these values, and a developer's owner differs from this one.
if (existsSync(".dev.vars"))
  throw new Error("Move apps/api/.dev.vars aside: this check sets its own")

const Reply = z.object({ type: z.literal("rpc"), id: z.string(), success: z.boolean() })
const Row = z.object({
  seq: z.number(),
  turnId: z.number(),
  event: z.object({
    type: z.string(),
    delta: z.string().optional(),
    message: z.string().optional(),
    name: z.string().optional(),
  }),
})
const Frame = z.object({ type: z.literal("events"), events: z.array(Row) })

type Row = z.infer<typeof Row>
type Turn = { rows: Row[] }

/** A port nothing is listening on right now; the check fails if another process takes it. */
async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, fetch: () => new Response(null) })
  const port = probe.port ?? probe.url.port

  await probe.stop(true)

  return Number(port)
}

function rpc<T>(socket: WebSocket, method: string, args: unknown[] = []): Promise<T> {
  const id = crypto.randomUUID()

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no reply for ${method}`)), 120_000)
    const onMessage = (event: MessageEvent) => {
      const parsed = Reply.extend({ result: z.unknown(), error: z.string().optional() }).safeParse(
        JSON.parse(String(event.data)),
      )

      if (!parsed.success || parsed.data.id !== id) return

      clearTimeout(timer)
      socket.removeEventListener("message", onMessage)

      if (!parsed.data.success) reject(new Error(`${method}: ${parsed.data.error}`))
      else resolve(parsed.data.result as T)
    }

    socket.addEventListener("message", onMessage)
    socket.send(JSON.stringify({ type: "rpc", id, method, args }))
  })
}

function open(origin: string, path: string, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new Client(`${origin.replace("http", "ws")}${path}`, { headers })

    socket.addEventListener("open", () => resolve(socket))
    socket.addEventListener("error", () => reject(new Error(`socket failed: ${path}`)))
  })
}

// SAFETY: Bun's WebSocket client takes `headers` as its second argument; the DOM type does not.
const Client = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket

async function signUp(origin: string): Promise<{ token: string; userId: string }> {
  const response = await fetch(`${origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify({
      name: "Live check",
      email: OWNER.email,
      password: OWNER.password,
      inviteCode: OWNER.setupCode,
    }),
  })

  if (response.status !== 200)
    throw new Error(`sign-up answered ${response.status}: ${await response.text()}`)

  const signed = z
    .object({ token: z.string(), user: z.object({ id: z.string() }) })
    .parse(await response.json())

  return { token: signed.token, userId: signed.user.id }
}

/** Runs one turn and returns only that turn's events. */
async function turn(
  socket: WebSocket,
  frames: Row[][],
  input: { threadId: number; text: string },
): Promise<Turn> {
  frames.length = 0
  const sent = await rpc<{ turnId: number }>(socket, "send", [
    { threadId: input.threadId, text: input.text, clientId: crypto.randomUUID() },
  ])
  const started = Date.now()

  for (;;) {
    const own = frames.flat().filter((row) => row.turnId === sent.turnId)

    if (own.some((row) => row.event.type === "done" || row.event.type === "error"))
      return { rows: own }

    if (Date.now() - started > 150_000) throw new Error(`turn ${sent.turnId} never finished`)

    await Bun.sleep(400)
  }
}

const replied = (turn: Turn) =>
  turn.rows
    .flatMap((row) => (row.event.type === "text" && row.event.delta ? [row.event.delta] : []))
    .join("")
const toolEvents = (turn: Turn) => turn.rows.filter((row) => row.event.type === "tool_start")
const errorEvents = (turn: Turn) =>
  turn.rows.filter((row) => row.event.type === "error").map((row) => String(row.event.message))
/** Usage is written once inference answers, so a refused turn that has one reached the model. */
const usedInference = (turn: Turn) => turn.rows.some((row) => row.event.type === "usage")

/** Closes the sockets, ends this check's own child, and waits for it to go. */
async function stop(child: ReturnType<typeof spawn> | undefined) {
  for (const socket of sockets) socket.close(1000, "Live check finished")

  if (child?.exitCode !== null) return

  child?.kill("SIGTERM")

  for (let wait = 0; child && child.exitCode === null && wait < 10_000; wait += 250)
    await Bun.sleep(250)
}

const scratch = await mkdtemp(join(tmpdir(), "vex-live-turn-"))
const failures: string[] = []
let server: ReturnType<typeof spawn> | undefined
const sockets = new Set<WebSocket>()
const logs: string[] = []

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    void stop(server)
      .then(() => rm(scratch, { recursive: true, force: true }))
      .finally(() => process.exit(130))
  })

try {
  const origin = `http://localhost:${await freePort()}`
  const secrets = join(scratch, "live.env")

  await writeFile(
    secrets,
    [
      `OWNER_EMAIL=${OWNER.email}`,
      `OWNER_SETUP_CODE=${OWNER.setupCode}`,
      "BETTER_AUTH_SECRET=local-live-check-better-auth-secret",
      `BETTER_AUTH_URL=${origin}`,
      "MASTER_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      "GATEWAY_SECRET=local-live-check-gateway-secret",
    ].join("\n"),
  )

  // A fresh local D1 and Durable Object store per run, removed below, so nothing carries over.
  // The config is named outright: without it, Wrangler follows the redirect a previous build
  // leaves in .wrangler/deploy and serves that bundle instead of this tree.
  const persist = ["--config", "./wrangler.jsonc", "--persist-to", join(scratch, "state")]
  const shell = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    TMPDIR: process.env.TMPDIR ?? "",
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
  }
  // SAFETY: the child gets only these variables, not the Worker's full Env, on purpose.
  const spawnOptions = (stdio: "pipe") =>
    ({ env: shell, stdio }) as unknown as Parameters<typeof spawn>[2]
  const migrate = spawnSync(
    "bunx",
    [
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "kriyabot-core",
      "--local",
      "--env-file",
      secrets,
      ...persist,
    ],
    // SAFETY: the same narrowed environment; spawnSync and spawn share the options shape here.
    { ...spawnOptions("pipe"), timeout: 120_000 } as unknown as Parameters<typeof spawnSync>[2],
  )

  if (migrate.status !== 0) throw new Error(`migrations failed: ${migrate.stderr.toString()}`)

  server = spawn(
    "bunx",
    [
      "wrangler",
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      origin.split(":").pop()!,
      "--enable-containers=false",
      "--env-file",
      secrets,
      ...persist,
    ],
    spawnOptions("pipe"),
  )
  server.stdout?.on("data", (chunk: Buffer) => logs.push(String(chunk)))
  server.stderr?.on("data", (chunk: Buffer) => logs.push(String(chunk)))

  const ready = Date.now()

  for (;;) {
    if (server.exitCode !== null)
      throw new Error(`wrangler dev exited with ${server.exitCode}:\n${logs.join("").slice(-2000)}`)

    try {
      const probe = await fetch(`${origin}/api/v1/session`)

      await probe.text()

      if (probe.status === 401) break
    } catch {
      // not listening yet
    }

    if (Date.now() - ready > 150_000)
      throw new Error(`wrangler dev never became ready:\n${logs.join("").slice(-2000)}`)

    await Bun.sleep(1000)
  }

  const { token, userId } = await signUp(origin)
  const headers = { Authorization: `Bearer ${token}`, Origin: origin }

  const hub = await open(origin, `/agents/user-hub/${userId}`, { ...headers, Upgrade: "websocket" })

  sockets.add(hub)
  const bots = await rpc<{ id: number }[]>(hub, "listBots")
  const bot =
    bots[0] ??
    (await rpc<{ id: number }>(hub, "createBot", [
      { name: "Live check", role: "Use your tools when asked." },
    ]))

  const agent = await open(origin, `/agents/bot-agent/${userId}:${bot.id}`, {
    ...headers,
    Upgrade: "websocket",
  })
  const frames: Row[][] = []

  sockets.add(agent)
  agent.addEventListener("message", (event: MessageEvent) => {
    const frame = Frame.safeParse(JSON.parse(String(event.data)))

    if (frame.success) frames.push(frame.data.events)
  })

  const run = async (model: string, text: string) => {
    await rpc(hub, "updateBot", [{ botId: bot.id, model }])

    return turn(agent, frames, { threadId: 1, text })
  }

  const working = await run(WORKING_MODEL, TOOL_PROMPT)

  console.log(`===== ${WORKING_MODEL} =====`)

  for (const row of working.rows) console.log(JSON.stringify(row))

  const text = replied(working)
  const markers = TEMPLATE_MARKERS.filter((marker) => text.includes(marker))

  if (text.length === 0) failures.push("a tool-using turn wrote no reply")

  if (markers.length > 0) failures.push(`a reply carried template markers: ${markers.join(", ")}`)

  const called = toolEvents(working).map((row) => row.event.name)

  if (!called.includes("memory_read"))
    failures.push(`a turn asked to read memory called no such tool: ${called.join(", ") || "none"}`)

  if (!working.rows.some((row) => row.event.type === "done"))
    failures.push("a tool-using turn never finished")

  if (errorEvents(working).length > 0)
    failures.push(`a plain turn failed: ${errorEvents(working).join("; ")}`)

  // The gate answers unknown until the catalog has been read once. Warming it keeps the leveled
  // turn a real answer rather than a fail-open, and a slow catalog is not a reason to fail.
  await Promise.race([
    rpc(hub, "listModels", [{ engineId: "workers-ai" }]).catch(() => undefined),
    Bun.sleep(20_000),
  ])

  const leveled = await run(LEVELED_MODEL, "Say hello in five words.")

  console.log(`===== ${LEVELED_MODEL} =====`)

  for (const row of leveled.rows) console.log(JSON.stringify(row))

  if (replied(leveled).length === 0) failures.push("a level-suffixed model wrote no reply")

  if (errorEvents(leveled).length > 0)
    failures.push(`a level-suffixed model failed: ${errorEvents(leveled).join("; ")}`)

  const refused = await run(REFUSED_MODEL, TOOL_PROMPT)

  console.log(`===== ${REFUSED_MODEL} =====`)

  for (const row of refused.rows) console.log(JSON.stringify(row))

  const refusal = errorEvents(refused)

  if (replied(refused).length > 0) failures.push("a refused model still wrote reply text")

  if (refusal.length !== 1 || !refusal[0]?.includes("a Workers AI model that cannot use tools"))
    failures.push(`a refused model did not say why: ${refusal.join("; ") || "no error"}`)

  if (toolEvents(refused).length > 0) failures.push("a refused model still called a tool")

  if (usedInference(refused)) failures.push("a refused model still reached inference")
} catch (cause) {
  failures.push(cause instanceof Error ? cause.message : String(cause))
} finally {
  for (const socket of sockets) socket.close(1000, "Live check finished")

  server?.kill("SIGTERM")
  await rm(scratch, { recursive: true, force: true })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)

  console.error(logs.join("").slice(-2000))
  process.exitCode = 1
} else {
  console.log(
    "PASS a tool-using turn replies in plain text, a leveled model runs, and an undrivable model is refused",
  )
}
