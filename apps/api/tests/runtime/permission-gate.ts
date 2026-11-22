import assert from "node:assert/strict"

import { readUserError, userErrorText } from "@vex/core/chat/user-errors"
import { ActionCategory, standingRuleCovers } from "@vex/core/protocol/permissions"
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

const SUMMARY_ONLY_ASK =
  "Permission request: Update the shared notes about you (the notes all your bots read)\n\nReply yes to run it once, or no to decline."

function shownAsk(toolName: string, input: JsonValue): string {
  return SUMMARY_ONLY_ASK.replace(
    "\n\nReply",
    `\n\n~~~json\n${JSON.stringify({ tool: toolName, arguments: input }, null, 2)}\n~~~\n\nReply`,
  )
}

/** Seeds the permission message and the proposal it is supposed to show. */
async function seedAsk(
  storage: Storage,
  toolName: string,
  input: JsonValue,
  shown = shownAsk(toolName, input),
  failed = false,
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
          JSON.stringify({ type: "text", delta: shown }),
        )
      ).seq,
    )

  await storage.exec(
    "INSERT INTO messages(thread_id, turn_id, role, text, status, first_seq, last_seq) VALUES (?, ?, 'assistant', ?, ?, ?, ?)",
    threadId,
    askTurn,
    failed
      ? `${shown}\n\n${userErrorText({ kind: "unknown", message: "The model stopped", ref: "unknown/provider" })}`
      : shown,
    failed ? "error" : "done",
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
  queued: "owner" | "legacy" | null = null,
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
    const clientId = crypto.randomUUID()

    if (queued) {
      await storage.exec(
        `INSERT INTO queued (thread_id, client_id, text, position, created_at, origin)
         VALUES (?, ?, ?, 0, ?, ?)`,
        threadId,
        clientId,
        text,
        Date.now(),
        queued === "owner" ? "user" : null,
      )
    }

    const sent = queued
      ? await callSocket(socket, crypto.randomUUID(), "resumeQueue", [{ threadId }])
      : await callSocket(socket, crypto.randomUUID(), "send", [{ threadId, clientId, text }])

    assert.equal(sent.success, true, sent.error ?? "Send failed")
    const [event] = await storage.exec("SELECT turn_id FROM events WHERE client_id = ?", clientId)
    const turnId = z.int().positive().parse(event?.turn_id)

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
  const approved = await seedAsk(storage, "user_memory_write", note, undefined, true)

  // Authorization for an accepting reply must never pass through a durable approved state.
  await storage.exec(`CREATE TRIGGER forbid_detached_grant BEFORE UPDATE ON pending_consents
    WHEN NEW.status = 'approved' BEGIN SELECT RAISE(FAIL, 'approval must stay in its turn'); END;`)

  const ran = await say(mf, storage, name, approved.threadId, "Yes", authorization)
  const ranEvents = await eventsOf(storage, approved.threadId)
  const call = ranEvents.find((event) => event.type === "tool_end")

  assert.equal(ranEvents.find((event) => event.type === "user_msg")?.payload.origin, "user")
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

  const hidden = await seedAsk(
    storage,
    "user_memory_write",
    { content: "This action never appeared in chat." },
    "Would you like me to keep going?",
  )

  await say(mf, storage, name, hidden.threadId, "Yes", authorization)
  assert.ok(
    (await eventsOf(storage, hidden.threadId)).every((event) => event.type !== "tool_end"),
    "an unshown action ran after an unrelated yes",
  )
  console.log("PASS a displayed sequence by itself cannot authorize an unshown request")

  const oldAsk = await seedAsk(
    storage,
    "user_memory_write",
    { content: "This edit was missing from the confirmation." },
    SUMMARY_ONLY_ASK,
  )

  await say(mf, storage, name, oldAsk.threadId, "Yes", authorization)
  assert.ok((await eventsOf(storage, oldAsk.threadId)).every((event) => event.type !== "tool_end"))
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", oldAsk.consentId),
    [{ status: "pending" }],
  )
  console.log("PASS a summary without the original arguments cannot authorize a call")

  const changed = await seedAsk(
    storage,
    "user_memory_write",
    { content: "A different note from the one the user saw." },
    shownAsk("user_memory_write", { content: "The note shown in the confirmation." }),
  )
  const expired = await seedAsk(storage, "user_memory_write", { content: "An expired note." })

  await storage.exec(
    "UPDATE pending_consents SET expires_at = created_at WHERE id = ?",
    expired.consentId,
  )

  for (const { threadId } of [changed, expired]) {
    await say(mf, storage, name, threadId, "Yes", authorization)
    assert.ok((await eventsOf(storage, threadId)).every((event) => event.type !== "tool_end"))
  }

  assert.ok(
    (await eventsOf(storage, expired.threadId)).some(
      (event) =>
        event.type === "text" &&
        event.payload.delta === "The permission request expired. Ask for it again.",
    ),
    "the chat did not explain why the expired request could not run",
  )

  const [failedReply] = await storage.exec(
    "SELECT text FROM messages WHERE thread_id = ? AND status = 'error' ORDER BY first_seq DESC LIMIT 1",
    expired.threadId,
  )
  const failure = readUserError(z.string().parse(failedReply?.text))

  assert.equal(failure.reply, "The permission request expired. Ask for it again.")
  assert.ok(failure.ref)
  assert.equal(failure.message, "This reply stopped early.")

  assert.deepEqual(
    await storage.exec(
      "SELECT status, args_json FROM pending_consents WHERE id = ?",
      expired.consentId,
    ),
    [{ status: "expired", args_json: "null" }],
  )
  const retainedMemory = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, { headers })

  assert.equal(z.object({ body: z.string() }).parse(await retainedMemory.json()).body, note.content)
  console.log("PASS changed arguments and expired approvals leave shared notes unchanged")

  const queued = await seedAsk(storage, "user_memory_write", { content: "Keep the old notes." })

  await say(mf, storage, name, queued.threadId, "Yes", authorization, "owner")
  const queuedEvents = await eventsOf(storage, queued.threadId)

  assert.equal(queuedEvents.find((event) => event.type === "user_msg")?.payload.origin, "user")
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", queued.consentId),
    [{ status: "pending" }],
  )
  assert.ok((await eventsOf(storage, queued.threadId)).every((event) => event.type !== "tool_end"))
  console.log("PASS a queued bare yes cannot approve a request before the caller sees it")

  const legacy = await seedAsk(storage, "user_memory_write", { content: "Leave the notes as-is." })

  await say(
    mf,
    storage,
    name,
    legacy.threadId,
    "Please leave the notes as they are.",
    authorization,
    "legacy",
  )
  const legacyEvents = await eventsOf(storage, legacy.threadId)

  assert.equal(legacyEvents.find((event) => event.type === "user_msg")?.payload.origin, undefined)
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", legacy.consentId),
    [{ status: "pending" }],
  )
  console.log("PASS old queue entries stay readable without acquiring approval authority")

  const connector = await seedAsk(storage, "user_memory_write", { content: "Review the notes." })
  const bridge = await mf.getWorker("attachment-collector-fixture")
  const connectorReply = await bridge.fetch(
    `https://fixture/?name=${encodeURIComponent(name)}&mcpMessage`,
    {
      method: "POST",
      body: JSON.stringify({
        client: "fixture",
        clientId: "runtime-connector-message",
        threadId: connector.threadId,
        text: "Summarize the notes in this chat.",
      }),
    },
  )

  assert.equal(connectorReply.status, 200)
  await connectorReply.text()
  const connectorEvents = await eventsOf(storage, connector.threadId)
  const connectorMessage = connectorEvents.find(({ type }) => type === "user_msg")

  assert.ok(connectorMessage)
  assert.equal(connectorMessage.payload.origin, "external")
  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_consents WHERE id = ?", connector.consentId),
    [{ status: "pending" }],
  )
  console.log("PASS an MCP message is retained without owner approval authority")

  const proposalChat = z
    .int()
    .parse(
      (
        await insertOne(
          storage,
          "INSERT INTO threads(created_at) VALUES (?) RETURNING id",
          Date.now(),
        )
      ).id,
    )

  // Simulate a half-written provider reply immediately before the terminal error. The gate
  // must put its own question beyond the model's open Markdown fence.
  await storage.exec(`CREATE TRIGGER seed_partial_proposal_reply AFTER INSERT ON pending_rule_proposals
    BEGIN
      INSERT INTO events(thread_id, turn_id, at, type, payload)
      VALUES (NEW.thread_id, NEW.turn_id, NEW.created_at, 'text', '{"type":"text","delta":"~~~"}');
      INSERT INTO messages(thread_id, turn_id, role, text, status, first_seq, last_seq)
      VALUES (NEW.thread_id, NEW.turn_id, 'assistant', '~~~', 'streaming',
        last_insert_rowid(), last_insert_rowid());
    END;`)

  const proposalTurn = await say(
    mf,
    storage,
    name,
    proposalChat,
    "Always allow saving skills",
    authorization,
  )
  const [proposal] = await storage.exec(
    "SELECT id, displayed_seq, status FROM pending_rule_proposals WHERE turn_id = ?",
    proposalTurn,
  )

  assert.equal(proposal?.status, "pending")
  assert.equal(typeof proposal?.displayed_seq, "number")
  const replies = await storage.exec(
    "SELECT text, status, first_seq FROM messages WHERE turn_id = ? AND role = 'assistant' ORDER BY id",
    proposalTurn,
  )

  assert.equal(replies[0]?.text, "~~~")
  assert.equal(replies[0]?.status, "done")
  assert.equal(replies[1]?.first_seq, proposal?.displayed_seq)
  assert.match(z.string().parse(replies[1]?.text), /^Permission rule .*\n\nReply yes to save it/)
  assert.equal(replies[1]?.status, "error")

  const rejected = await say(mf, storage, name, proposalChat, "No", authorization)

  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_rule_proposals WHERE turn_id = ?", proposalTurn),
    [{ status: "declined" }],
  )
  assert.deepEqual(
    await storage.exec(
      "SELECT verdict FROM permission_audits WHERE turn_id = ? AND tool_name = 'standing-rule'",
      rejected,
    ),
    [{ verdict: "hard_block" }],
  )
  console.log("PASS the gate shows its own proposal and a no closes it")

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
      .object({ toolPattern: z.string().nullable(), category: ActionCategory })
      .parse(saved.result)

    assert.equal(rule.toolPattern, "skill_save")
    assert.equal(rule.category, "publishing_or_sharing")
    assert.deepEqual(
      await hubStorage.exec("SELECT tool_pattern, target_glob, bound FROM standing_permissions"),
      [{ tool_pattern: "skill_save", target_glob: null, bound: 1 }],
    )
    assert.equal(
      standingRuleCovers(
        rule,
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

    const url = "https://api.example.test/private"
    const deny = await callSocket(socket, crypto.randomUUID(), "addStandingPermission", [
      { effect: "deny", policy: `Never use secret_fetch on ${url}` },
    ])

    assert.equal(deny.success, true, deny.error ?? "The URL rule was refused")
    const blocked = await seedAsk(storage, "secret_fetch", {
      method: "POST",
      secret: "fixture",
      url,
    })
    const blockedTurn = await say(mf, storage, name, blocked.threadId, "Yes", authorization)

    assert.deepEqual(
      await storage.exec(
        "SELECT verdict, reviewer FROM permission_audits WHERE turn_id = ? AND tool_name = 'secret_fetch'",
        blockedTurn,
      ),
      [{ verdict: "hard_block", reviewer: "standing-rule" }],
    )
    console.log("PASS a saved Never rule blocks the credential tool's actual URL")
  } finally {
    socket.close(1000, "Permission gate finished")
  }

  console.log("PASS a saved rule binds to the tool it names, and rule-free words are refused")

  const nextProposal = await say(
    mf,
    storage,
    name,
    proposalChat,
    "Always allow saving skills for this bot",
    authorization,
  )
  const accepted = await say(mf, storage, name, proposalChat, "Yes", authorization)

  assert.deepEqual(
    await storage.exec("SELECT status FROM pending_rule_proposals WHERE turn_id = ?", nextProposal),
    [{ status: "accepted" }],
  )
  const [savedNotice] = await storage.exec(
    "SELECT text FROM messages WHERE turn_id = ? AND role = 'assistant' ORDER BY id LIMIT 1",
    accepted,
  )

  assert.match(z.string().parse(savedNotice?.text), /^Permission rule saved\./)
  console.log("PASS a conversational rule save is visible even when the model fails")
}
