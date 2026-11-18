import assert from "node:assert/strict"

import { standingRuleCovers } from "@vex/core/protocol/permissions"
import { argsHash } from "@vex/core/rules/context"
import type { JsonValue } from "@vex/core/utils/json"
import type { DurableObjectStorageHandle, Miniflare } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE } from "./worker-harness"

/**
 * The gate's promise, checked through the real Worker: a reply that approves runs the call it
 * approved, a reply that declines says so in words, and a saved rule binds to the tool it names
 * and to nothing else. The model is not involved: no AI binding is supplied, so the turn fails
 * after the gate has done its part, which is exactly the case a person must still be told about.
 */

type Storage = DurableObjectStorageHandle

const Payload = z.looseObject({ type: z.string(), ok: z.boolean().optional() })

async function insertOne(storage: Storage, sql: string, ...values: unknown[]) {
  const [row] = await storage.exec(sql, ...values)

  assert.ok(row, `No row returned by ${sql}`)

  return row
}

const ASK = "Shall I save that to your notes? Reply yes to run it once."

/** Seeds what the chat shows when the gate pauses: the ask, its message, and the open consent. */
async function seedAsk(
  storage: Storage,
  toolName: string,
  input: JsonValue,
): Promise<{ threadId: number; consentId: string }> {
  const now = Date.now()
  const threadId = z
    .int()
    .parse(
      (await insertOne(storage, "INSERT INTO threads(created_at) VALUES (?) RETURNING id", now)).id,
    )
  const askTurn = z
    .int()
    .parse(
      (
        await insertOne(
          storage,
          "INSERT INTO turns(thread_id, started_at, ended_at, outcome) VALUES (?, ?, ?, 'done') RETURNING id",
          threadId,
          now,
          now,
        )
      ).id,
    )
  const seq = z
    .int()
    .parse(
      (
        await insertOne(
          storage,
          "INSERT INTO events(thread_id, turn_id, at, type, payload) VALUES (?, ?, ?, 'text', ?) RETURNING seq",
          threadId,
          askTurn,
          now,
          JSON.stringify({ type: "text", delta: ASK }),
        )
      ).seq,
    )

  await storage.exec(
    "INSERT INTO messages(thread_id, turn_id, role, text, status, first_seq, last_seq) VALUES (?, ?, 'assistant', ?, 'done', ?, ?)",
    threadId,
    askTurn,
    ASK,
    seq,
    seq,
  )

  const consentId = crypto.randomUUID()

  await storage.exec(
    `INSERT INTO pending_consents (
       id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
       args_hash, args_json, status, created_at, expires_at, settled_at, displayed_seq
     ) VALUES (?, ?, ?, ?, 'user-memory', 'local_work', 'Update the shared notes about you',
       'the notes all your bots read', ?, ?, 'pending', ?, ?, NULL, ?)`,
    consentId,
    threadId,
    askTurn,
    toolName,
    await argsHash(toolName, input),
    JSON.stringify(input),
    now,
    now + 30 * 60 * 1000,
    seq,
  )

  return { threadId, consentId }
}

/** Sends one message on a fresh BotAgent socket and waits for its turn to end. */
async function say(
  mf: Miniflare,
  storage: Storage,
  name: string,
  threadId: number,
  text: string,
  authorization: string,
): Promise<number> {
  const worker = await mf.getWorker(FIXTURE.worker)
  const response = await worker.fetch(`${FIXTURE.origin}/agents/bot-agent/${name}`, {
    headers: { Authorization: authorization, Origin: FIXTURE.origin, Upgrade: "websocket" },
  })

  assert.equal(response.status, 101)
  const socket = response.webSocket

  assert.ok(socket)
  socket.accept()

  try {
    const sent = await callSocket(socket, crypto.randomUUID(), "send", [
      { threadId, clientId: crypto.randomUUID(), text },
    ])

    assert.equal(sent.success, true, sent.error ?? "Send failed")
    const { turnId } = z.object({ turnId: z.int().positive() }).parse(sent.result)

    for (let attempt = 0; attempt < 200; attempt += 1) {
      const [row] = await storage.exec("SELECT ended_at FROM turns WHERE id = ?", turnId)

      if (row?.ended_at !== null && row?.ended_at !== undefined) return turnId

      await Bun.sleep(25)
    }

    throw new Error(`Turn ${turnId} never ended`)
  } finally {
    socket.close(1000, "Permission gate finished")
  }
}

async function eventsOf(storage: Storage, threadId: number) {
  const rows = await storage.exec(
    "SELECT type, payload FROM events WHERE thread_id = ? ORDER BY seq",
    threadId,
  )

  return rows.map((row) => ({
    type: z.object({ type: z.string() }).parse(row).type,
    payload: Payload.parse(JSON.parse(z.object({ payload: z.string() }).parse(row).payload)),
  }))
}

export async function checkPermissionGate(mf: Miniflare, name: string, authorization: string) {
  const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", { name })
  const worker = await mf.getWorker(FIXTURE.worker)
  const headers = { Authorization: authorization, Origin: FIXTURE.origin }
  const note = { content: "I prefer short answers and British spelling." }
  const approved = await seedAsk(storage, "user_memory_write", note)

  const ran = await say(mf, storage, name, approved.threadId, "Yes", authorization)
  const ranEvents = await eventsOf(storage, approved.threadId)
  const call = ranEvents.find((event) => event.type === "tool_end")

  assert.ok(call, "the approved call never ran")
  assert.equal(call.payload.ok, true)
  assert.ok(
    ranEvents.some(
      (event) => event.type === "text" && String(event.payload.delta).includes("so it ran"),
    ),
    "the chat never said the approval ran",
  )

  const audits = await storage.exec(
    "SELECT tool_name, verdict, reviewer, basis FROM permission_audits WHERE turn_id = ?",
    ran,
  )

  assert.equal(audits.length, 1)
  assert.equal(audits[0]?.verdict, "allow")
  assert.equal(audits[0]?.reviewer, "consent")
  assert.deepEqual(JSON.parse(z.string().parse(audits[0]?.basis)), {
    kind: "consent",
    consentId: approved.consentId,
  })
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", approved.consentId),
    [{ status: "consumed" }],
  )

  const memory = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, {
    headers,
    redirect: "manual",
  })

  assert.equal(z.object({ body: z.string() }).parse(await memory.json()).body, note.content)
  console.log("PASS an approved request runs the call it approved, once, and says so")

  const declined = await seedAsk(storage, "user_memory_write", { content: "Not this one." })

  await say(mf, storage, name, declined.threadId, "No", authorization)
  const declineEvents = await eventsOf(storage, declined.threadId)
  const said = declineEvents
    .filter((event) => event.type === "text")
    .map((event) => String(event.payload.delta))

  assert.ok(
    declineEvents.every((event) => event.type !== "tool_end"),
    "a denied call ran anyway",
  )
  assert.ok(
    said.some((text) => text.includes("Nothing was run. You declined")),
    "the chat never said the request was declined",
  )
  assert.ok(
    said.every((text) => !text.trimStart().startsWith("{")),
    "the reply was machine output",
  )
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", declined.consentId),
    [{ status: "rejected" }],
  )
  console.log("PASS a declined request is not run, and the chat says it in words")

  const hubName = name.split(":")[0] ?? name
  const hubStorage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
    name: hubName,
  })
  const hub = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${hubName}`, {
    headers: { ...headers, Upgrade: "websocket" },
  })

  assert.equal(hub.status, 101)
  const socket = hub.webSocket

  assert.ok(socket)
  socket.accept()

  try {
    const saved = await callSocket(socket, crypto.randomUUID(), "addStandingPermission", [
      { effect: "allow", policy: "Always allow saving skills" },
    ])

    assert.equal(saved.success, true, saved.error ?? "The rule was refused")
    const rule = z
      .object({ toolPattern: z.string().nullable(), category: z.string() })
      .parse(saved.result)

    assert.equal(rule.toolPattern, "skill_save")
    assert.equal(rule.category, "publishing_or_sharing")
    assert.deepEqual(
      await hubStorage.exec("SELECT tool_pattern, target_glob, bound FROM standing_permissions"),
      [{ tool_pattern: "skill_save", target_glob: null, bound: 1 }],
    )
    assert.equal(
      standingRuleCovers(
        { category: rule.category as "publishing_or_sharing", toolPattern: rule.toolPattern },
        "bot_create",
        { name: "Week Planner" },
        "system_or_credentials",
        "allow",
      ),
      false,
    )

    const refused = await callSocket(socket, crypto.randomUUID(), "addStandingPermission", [
      { effect: "allow", policy: "Always allow sending emails on my behalf" },
    ])

    assert.equal(refused.success, false)
    assert.match(String(refused.error), /did not save it/)

    const wildcard = await callSocket(socket, crypto.randomUUID(), "addStandingPermission", [
      { effect: "allow", policy: "Always allow everything I ask for", toolPattern: "*" },
    ])

    assert.equal(wildcard.success, false)
    assert.match(String(wildcard.error), /takes no tool pattern or target/)
  } finally {
    socket.close(1000, "Permission gate finished")
  }

  console.log("PASS a saved rule binds to the tool it names, and rule-free words are refused")
}
