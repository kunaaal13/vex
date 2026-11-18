/**
 * Live model check: one real turn against the real Workers AI binding, through apps/api under
 * `wrangler dev`. Prints every raw turn event and fails on the two defects a turn must never show.
 *
 * 1. A reply carries no chat-template markers, and a turn asked to use a tool emits one.
 * 2. A bot pointed at a model Vex cannot drive fails loudly, with no reply text.
 *
 * Run from apps/api with a Cloudflare login that can reach the account's AI binding:
 *
 *   CLOUDFLARE_ACCOUNT_ID=<id> bun run test:live
 *
 * Headless: it starts and stops its own dev server and needs no desktop app.
 */
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

const PORT = 8788
const ORIGIN = `http://localhost:${PORT}`
const OWNER = {
  email: "owner@example.test",
  password: "local-live-check-password",
  setupCode: "local-live-check-owner-setup-code-32-chars",
}
/** What a chat template leaves in the text when the model is not driven as a chat model. */
const TEMPLATE_MARKERS = [
  " thinking",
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
const REFUSED_MODEL = "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b"
/** A supported model the picker offers with reasoning levels; the level is not a catalog id. */
const LEVELED_MODEL = "@cf/zai-org/glm-5.2[high]"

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
  }),
})
const Frame = z.object({ type: z.literal("events"), events: z.array(Row) })

type Row = z.infer<typeof Row>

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

// SAFETY: Bun's WebSocket client takes `headers` as its second argument; the DOM type does not.
const Client = WebSocket as unknown as new (
  url: string,
  options: { headers: Record<string, string> },
) => WebSocket

function open(path: string, headers: Record<string, string>): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new Client(`${ORIGIN.replace("http", "ws")}${path}`, { headers })

    socket.addEventListener("open", () => resolve(socket))
    socket.addEventListener("error", () => reject(new Error(`socket failed: ${path}`)))
  })
}

async function session(): Promise<{ token: string; userId: string }> {
  const body = {
    name: "Live check",
    email: OWNER.email,
    password: OWNER.password,
    inviteCode: OWNER.setupCode,
  }
  const signUp = await fetch(`${ORIGIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify(body),
  })
  const signed = z
    .object({ token: z.string(), user: z.object({ id: z.string() }) })
    .safeParse(await signUp.json())

  if (signed.success) return { token: signed.data.token, userId: signed.data.user.id }

  const signIn = await fetch(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ email: OWNER.email, password: OWNER.password }),
  })
  const existing = z
    .object({ token: z.string(), user: z.object({ id: z.string() }) })
    .parse(await signIn.json())

  return { token: existing.token, userId: existing.user.id }
}

/** Runs one turn and returns every event it wrote. */
async function turn(
  agent: WebSocket,
  frames: Row[][],
  input: { threadId: number; text: string },
): Promise<Row[]> {
  frames.length = 0
  const sent = await rpc<{ turnId: number }>(agent, "send", [
    { threadId: input.threadId, text: input.text, clientId: crypto.randomUUID() },
  ])
  const started = Date.now()

  while (Date.now() - started < 150_000) {
    const own = frames.flat().filter((row) => row.turnId === sent.turnId)

    if (own.some((row) => row.event.type === "done" || row.event.type === "error"))
      return frames.flat()

    await Bun.sleep(400)
  }

  throw new Error(`turn ${sent.turnId} never finished`)
}

const replied = (events: Row[]) =>
  events
    .filter((row) => row.event.type === "text")
    .map((row) => String(row.event.delta))
    .join("")
const toolEvents = (events: Row[]) => events.filter((row) => row.event.type === "tool_start")
const errorEvents = (events: Row[]) =>
  events.filter((row) => row.event.type === "error").map((row) => String(row.event.message))

const scratch = await mkdtemp(join(tmpdir(), "vex-live-turn-"))
const secrets = join(scratch, "live.env")

await writeFile(
  secrets,
  [
    `OWNER_EMAIL=${OWNER.email}`,
    `OWNER_SETUP_CODE=${OWNER.setupCode}`,
    "BETTER_AUTH_SECRET=local-live-check-better-auth-secret",
    `BETTER_AUTH_URL=${ORIGIN}`,
    "MASTER_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    "GATEWAY_SECRET=local-live-check-gateway-secret",
  ].join("\n"),
)

// A fresh local D1 and Durable Object store per run, removed below, so nothing carries over.
// Wrangler would otherwise serve the bundle a previous run left in .wrangler/tmp.
await rm(".wrangler/tmp", { recursive: true, force: true })

const persist = ["--persist-to", join(scratch, "state")]
const migrate = spawnSync(
  "bunx",
  ["wrangler", "d1", "migrations", "apply", "kriyabot-core", "--local", ...persist],
  { env: process.env, stdio: "pipe" },
)

if (migrate.status !== 0) throw new Error(migrate.stderr.toString())

const server = spawn(
  "bunx",
  [
    "wrangler",
    "dev",
    "--port",
    String(PORT),
    "--enable-containers=false",
    "--env-file",
    secrets,
    ...persist,
  ],
  { env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId }, stdio: ["ignore", "pipe", "pipe"] },
)
const output: string[] = []

server.stdout.on("data", (chunk: Buffer) => output.push(String(chunk)))
server.stderr.on("data", (chunk: Buffer) => output.push(String(chunk)))

const failures: string[] = []
let failed = true

try {
  const ready = Date.now()

  for (;;) {
    try {
      const probe = await fetch(`${ORIGIN}/api/v1/session`)

      await probe.text()

      if (probe.status === 401) break
    } catch {
      // not listening yet
    }

    if (Date.now() - ready > 150_000)
      throw new Error(`wrangler dev never became ready:\n${output.join("")}`)

    await Bun.sleep(1000)
  }

  const { token, userId } = await session()
  const headers = { Authorization: `Bearer ${token}`, Origin: ORIGIN }

  const hub = await open(`/agents/user-hub/${userId}`, { ...headers, Upgrade: "websocket" })
  const bots = await rpc<{ id: number; kind: string }[]>(hub, "listBots")
  const bot =
    bots[0] ??
    (await rpc<{ id: number }>(hub, "createBot", [
      { name: "Live check", role: "Use your tools when asked." },
    ]))

  const agent = await open(`/agents/bot-agent/${userId}:${bot.id}`, {
    ...headers,
    Upgrade: "websocket",
  })
  const frames: Row[][] = []

  agent.addEventListener("message", (event: MessageEvent) => {
    const frame = Frame.safeParse(JSON.parse(String(event.data)))

    if (frame.success) frames.push(frame.data.events)
  })

  await rpc(hub, "updateBot", [{ botId: bot.id, model: "@cf/openai/gpt-oss-120b" }])
  const toolTurn = await turn(agent, frames, { threadId: 1, text: TOOL_PROMPT })

  console.log("===== turn 1, @cf/openai/gpt-oss-120b =====")

  for (const row of toolTurn) console.log(JSON.stringify(row))

  const text = replied(toolTurn)
  const markers = TEMPLATE_MARKERS.filter((marker) => text.includes(marker))

  if (markers.length > 0) failures.push(`a reply carried template markers: ${markers.join(", ")}`)

  if (toolEvents(toolTurn).length === 0)
    failures.push("a turn asked to use a tool emitted no tool event")

  if (errorEvents(toolTurn).length > 0)
    failures.push(`a plain turn failed: ${errorEvents(toolTurn).join("; ")}`)

  await rpc(hub, "updateBot", [{ botId: bot.id, model: LEVELED_MODEL }])
  const leveledTurn = await turn(agent, frames, { threadId: 1, text: "Say hello in five words." })

  console.log(`===== turn 2, ${LEVELED_MODEL} =====`)

  for (const row of leveledTurn) console.log(JSON.stringify(row))

  if (replied(leveledTurn).length === 0) failures.push("a level-suffixed model wrote no reply")

  if (errorEvents(leveledTurn).length > 0)
    failures.push(`a level-suffixed model failed: ${errorEvents(leveledTurn).join("; ")}`)

  await rpc(hub, "updateBot", [{ botId: bot.id, model: REFUSED_MODEL }])
  const refusedTurn = await turn(agent, frames, { threadId: 1, text: TOOL_PROMPT })

  console.log(`===== turn 3, ${REFUSED_MODEL} =====`)

  for (const row of refusedTurn) console.log(JSON.stringify(row))

  const refusal = errorEvents(refusedTurn)

  if (replied(refusedTurn).length > 0) failures.push("a refused model still wrote reply text")

  if (!refusal.some((message) => message.includes("deepseek-r1-distill-qwen-32b")))
    failures.push(`a refused model did not say why: ${refusal.join("; ") || "no error"}`)

  hub.close()
  agent.close()
  failed = false
} catch (cause) {
  failures.push(cause instanceof Error ? cause.message : String(cause))
} finally {
  server.kill("SIGTERM")
  await rm(scratch, { recursive: true, force: true })

  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`)

    console.error(output.join("").slice(-4000))
    process.exitCode = 1
  } else if (!failed) {
    console.log(
      "PASS a tool-using turn replies in plain text, a leveled model runs, and an undrivable model is refused",
    )
  }
}
