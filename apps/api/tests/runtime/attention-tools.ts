import assert from "node:assert/strict"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import { PushNotice } from "@vex/core/notify/push-messages"
import { NotificationMessage } from "@vex/core/notify/schema"
import { Response } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "user_attention_tools"
const QUESTION = "Private fixture question. Which color?"
const PROPOSAL = "Private fixture note for the proposed permission."
const MODEL_SCRIPT = `import { WorkerEntrypoint } from "cloudflare:workers"
export class Model extends WorkerEntrypoint {
  models() { return [] }
  run(_model, input) {
    const messages = input.messages ?? []
    const raw = messages.findLast((message) => message.role === "user")?.content
    const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "")
    const answered = messages.some((message) => message.role === "tool")
    const question = !answered && text.includes("[[SHOW_QUESTION]]")
    const oversized = !answered && text.includes("[[OVERSIZED_CONSENT]]")
    const consent = oversized || (!answered && text.includes("[[SHOW_CONSENT]]"))
    const name = question ? "ask_user" : "user_memory_write"
    const args = question
      ? { question: ${JSON.stringify(QUESTION)}, options: [{ label: "Blue" }] }
      : { content: oversized ? "note" + "\\t".repeat(17000) + "end" : ${JSON.stringify(PROPOSAL)} }
    const message = question || consent
      ? { content: "", tool_calls: [{ id: "fixture_call", type: "function",
          function: { name, arguments: JSON.stringify(args) } }] }
      : { content: "Fixture reply." }
    return Response.json({
      choices: [{ index: 0, message: { role: "assistant", ...message },
        finish_reason: question || consent ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    })
  }
}`

async function waitFor<T>(
  label: string,
  read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  const deadline = Date.now() + 10_000

  while (Date.now() < deadline) {
    const found = await read()

    if (found !== undefined) return found

    await Bun.sleep(25)
  }

  throw new Error(`Timed out waiting for ${label}`)
}

/** Runs question and permission tools through the real Worker, using a local model fixture. */
export async function checkAttentionTools(directory: string): Promise<void> {
  const { mf, worker, db, outbound, backgroundErrors } = await startWorker(directory, {
    plan: "plan_unconfigured_fixture",
    reply: "Fixture reply.",
    modelScript: MODEL_SCRIPT,
    async respond(request) {
      return request.url === "https://models.dev/api.json" ? Response.json({}) : null
    },
  })
  const sockets: RuntimeSocket[] = []

  async function connect(path: string) {
    const response = await worker.fetch(`${FIXTURE.origin}/agents/${path}`, {
      headers: {
        Authorization: `Bearer ${FIXTURE.token}`,
        Origin: FIXTURE.origin,
        Upgrade: "websocket",
      },
    })

    assert.equal(response.status, 101)
    const socket = response.webSocket

    assert.ok(socket)
    socket.accept()
    sockets.push(socket)

    return socket
  }

  try {
    await seedOwnerSession(db, { userId: USER, email: FIXTURE.email, token: FIXTURE.token })
    const hub = await connect(`user-hub/${USER}`)
    const received: NotificationMessage[] = []

    hub.addEventListener("message", ({ data }) => {
      if (typeof data !== "string") return

      const parsed = NotificationMessage.safeParse(JSON.parse(data))

      if (parsed.success) received.push(parsed.data)
    })

    const roster = await callSocket(hub, "attention-bots", "listBots")
    const bot = z
      .array(z.object({ id: z.int().positive(), kind: z.string() }))
      .parse(roster.result)
      .find(({ kind }) => kind === "vector")

    assert.ok(bot)
    const chat = await connect(`bot-agent/${USER}:${bot.id}`)

    async function send(threadId: number, text: string) {
      const sent = await callSocket(chat, crypto.randomUUID(), "send", [
        { threadId, clientId: crypto.randomUUID(), text },
      ])

      assert.equal(sent.success, true, sent.error ?? "send failed")
    }

    async function start(text: string) {
      const thread = await callSocket(chat, crypto.randomUUID(), "createThread")
      const { id } = z.object({ id: z.int().positive() }).parse(thread.result)

      await send(id, text)

      return id
    }

    async function events(threadId: number) {
      const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
        { threadId, fromSeq: 0 },
      ])

      return ThreadReplay.parse(replay.result).events
    }

    const questionThread = await start("Ask me a question. [[SHOW_QUESTION]]")
    const question = await waitFor("question notice while the BotAgent socket is open", () =>
      received.find((notice) => notice.eventId.startsWith("card:")),
    )

    assert.equal(question.kind, "needs-you")
    assert.equal(question.url, `/bots/${bot.id}?thread=${questionThread}`)
    assert.equal(question.body, "Open Vex to answer.")
    const card = (await events(questionThread)).find((record) => record.event.type === "approval")

    assert.ok(card?.event.type === "approval")
    assert.equal(card.event.detail, QUESTION)
    await send(questionThread, "Blue")
    await waitFor("the question to accept a reply", async () =>
      (await events(questionThread)).find((record) => record.event.type === "answer"),
    )

    const consentThread = await start("What can you do? [[SHOW_CONSENT]]")
    const consent = await waitFor("permission notice", () =>
      received.find((notice) => notice.eventId.startsWith("permission:")),
    )
    const shown = (await events(consentThread)).find(
      (record) => record.event.type === "text" && record.event.delta.includes(PROPOSAL),
    )

    assert.ok(shown)
    assert.equal(consent.kind, "needs-you")
    assert.equal(consent.url, `/bots/${bot.id}?thread=${consentThread}&at=${shown.seq}`)
    assert.equal(consent.body, "Open Vex to review the request.")
    await send(consentThread, "No")

    const botStore = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", {
      name: `${USER}:${bot.id}`,
    })
    const oversizedThread = await start("What can you do? [[OVERSIZED_CONSENT]]")
    const unavailable = await waitFor("the unavailable permission message", async () =>
      (await events(oversizedThread)).find(
        (record) =>
          record.event.type === "text" &&
          record.event.delta.includes("Vex could not show the full permission request"),
      ),
    )

    const discarded = await botStore.exec(
      "SELECT status, args_json FROM pending_consents WHERE thread_id = ? AND turn_id = ?",
      oversizedThread,
      unavailable.turnId,
    )

    assert.deepEqual(discarded, [{ status: "expired", args_json: "null" }])
    await send(oversizedThread, "Yes")
    const followUp = await waitFor("the reply to an unavailable permission request", async () => {
      const replay = await events(oversizedThread)
      const reply = replay.filter((record) => record.turnId > unavailable.turnId)

      return reply.some((record) => record.event.type === "done") ? reply : undefined
    })

    assert.ok(
      !followUp.some(
        (record) => record.event.type === "text" && record.event.delta.includes("Still waiting"),
      ),
      "The chat asked the user to answer a permission request it could not show",
    )

    const now = Date.now()
    const time = (offset: number) => new Date(now + offset * 60_000).toISOString().slice(11, 16)
    const setQuiet = async (quietHours: { start: string; end: string } | null) => {
      const settings = await callSocket(hub, crypto.randomUUID(), "setNotificationSettings", [
        { timezone: "UTC", quietHours },
      ])

      assert.equal(settings.success, true, settings.error ?? "setNotificationSettings failed")
    }

    await setQuiet({ start: time(-60), end: time(60) })

    const hubStore = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
      name: USER,
    })
    const quietThread = await start("Show me a different test. [[SHOW_CONSENT]]")
    const deferred = await waitFor("deferred permission notice", async () => {
      const rows = await hubStore.exec(
        "SELECT notice FROM notification_events WHERE decision = 'deferred'",
      )

      return rows
        .map((row) => PushNotice.parse(JSON.parse(z.string().parse(row.notice))))
        .find(({ subject }) => subject?.kind === "permission" && subject.threadId === quietThread)
    })

    assert.ok(deferred.subject?.kind === "permission")
    const { requestId } = deferred.subject

    await send(quietThread, "No")
    await waitFor("permission decline", async () => {
      const [row] = await botStore.exec(
        "SELECT status FROM pending_consents WHERE id = ?",
        requestId,
      )

      return row?.status === "rejected" ? row : undefined
    })
    await setQuiet(null)
    await waitFor("stale notice to be suppressed", async () => {
      const [row] = await hubStore.exec(
        "SELECT status FROM notification_deliveries WHERE event_id = ?",
        deferred.eventId,
      )

      return row?.status === "suppressed" ? row : undefined
    })

    assert.ok(!received.some(({ eventId }) => eventId === deferred.eventId))
    const redundant = await hubStore.exec(
      "SELECT id FROM notification_events WHERE id = ?",
      `turn:${bot.id}:${consentThread}:${shown.turnId}`,
    )

    assert.deepEqual(redundant, [], "A completed turn must not send another notice for its request")
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log(
      "PASS questions and permissions notify through the real Worker without private text",
    )
  } finally {
    for (const socket of sockets) socket.close(1000, "Attention tools finished")

    await mf.dispose()
  }
}
