import assert from "node:assert/strict"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import { ThreadQueue } from "@vex/core/chat/queue-schema"
import type { Miniflare } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE } from "./worker-harness"

async function rpc(
  socket: RuntimeSocket,
  method: "send" | "listQueue" | "subscribe" | "resumeQueue",
  input: { threadId: number; fromSeq?: number; text?: string; clientId?: string },
) {
  const reply = await callSocket(socket, crypto.randomUUID(), method, [input])

  assert.equal(reply.success, true, reply.error ?? "RPC failed")

  return reply.result
}

/** Exercises a failed turn closure and browser cursor recovery across real BotAgent lifetimes. */
export async function checkRecovery(mf: Miniflare, name: string, authorization: string) {
  const worker = await mf.getWorker(FIXTURE.worker)
  const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", { name })
  const threadId = 1
  const sockets = new Set<RuntimeSocket>()
  const connect = async () => {
    const response = await worker.fetch(`${FIXTURE.origin}/agents/bot-agent/${name}`, {
      headers: { Authorization: authorization, Origin: FIXTURE.origin, Upgrade: "websocket" },
      redirect: "manual",
    })

    assert.equal(response.status, 101)
    const socket = response.webSocket

    assert.ok(socket)
    sockets.add(socket)
    socket.accept()

    return socket
  }
  const evict = async (socket: RuntimeSocket) => {
    socket.close(1000, "Recreate BotAgent")
    sockets.delete(socket)
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "BotAgent", { name, webSockets: "close" })
  }
  const replay = async (socket: RuntimeSocket, fromSeq: number) =>
    ThreadReplay.parse(await rpc(socket, "subscribe", { threadId, fromSeq }))
  const queue = async (socket: RuntimeSocket) =>
    ThreadQueue.parse(await rpc(socket, "listQueue", { threadId }))

  try {
    const socket = await connect()

    await replay(socket, 0)
    await storage.exec(`CREATE TRIGGER runtime_fail_closure BEFORE UPDATE OF ended_at ON turns
      WHEN NEW.ended_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'runtime fixture: closure failed'); END`)
    const message = { threadId, text: "Interrupted runtime turn", clientId: "runtime-interrupted" }
    const { turnId } = z
      .object({ turnId: z.int().positive() })
      .parse(await rpc(socket, "send", message))
    const waiting = { threadId, text: "Keep queued until resumed", clientId: "runtime-waiting" }

    assert.deepEqual(await rpc(socket, "send", waiting), { turnId: null })
    // Paused acknowledges the failed close; do not race eviction against the executor.
    const deadline = Date.now() + 5000
    let pending = await queue(socket)

    while (!pending.paused && Date.now() < deadline) {
      await Bun.sleep(20)
      pending = await queue(socket)
    }

    assert.equal(pending.paused, true, "failed close must hold the queue")
    assert.deepEqual(
      pending.items.map((item) => item.text),
      [waiting.text],
    )
    await storage.exec("DROP TRIGGER runtime_fail_closure")

    // No external tool is invoked: seed only the missing approval event and its projection.
    const approval = {
      type: "approval",
      cardId: "runtime-approval",
      action: "write",
      detail: "Runtime fixture",
    } as const

    await storage.exec(
      `INSERT INTO events(thread_id, turn_id, at, type, payload) VALUES (?, ?, ?, 'approval', ?)`,
      threadId,
      turnId,
      Date.now(),
      JSON.stringify(approval),
    )
    await storage.exec(
      `INSERT INTO cards(id, thread_id, turn_id, action, detail, state, opened_seq)
      SELECT ?, thread_id, turn_id, ?, ?, 'open', seq FROM events WHERE turn_id = ? AND type = 'approval'`,
      approval.cardId,
      approval.action,
      approval.detail,
      turnId,
    )
    const before = await replay(socket, 0)

    assert.deepEqual(before.events.at(-1)?.event, approval)
    await evict(socket)

    const recovered = await connect()
    const delta = await replay(recovered, before.cursor)

    assert.equal(delta.window, null)
    assert.deepEqual(
      delta.events.map((record) => record.event),
      [
        { type: "answer", cardId: approval.cardId, decision: "expired" },
        { type: "error", message: "The reply was interrupted. Send your message again." },
      ],
    )
    assert.ok(
      delta.events.every(
        (record) =>
          record.turnId === turnId && record.threadId === threadId && record.seq > before.cursor,
      ),
    )
    assert.equal(delta.cursor, delta.events.at(-1)?.seq)
    assert.deepEqual(await rpc(recovered, "send", message), { turnId })
    const firstQueue = await queue(recovered)

    await evict(recovered)
    const again = await connect()

    assert.deepEqual(await replay(again, before.cursor), delta)
    assert.deepEqual(await replay(again, delta.cursor), {
      events: [],
      cursor: delta.cursor,
      window: null,
    })
    const secondQueue = await queue(again)
    const retry = await rpc(again, "send", waiting)

    assert.deepEqual(
      { firstQueue, secondQueue, retry },
      { firstQueue: pending, secondQueue: pending, retry: { turnId: null } },
      "reconnect must preserve the queue hold and not redispatch a queued retry",
    )
    const following = {
      threadId,
      text: "Do this after the queued message",
      clientId: "runtime-following",
    }

    assert.deepEqual(await rpc(again, "send", following), { turnId: null })
    const extended = await queue(again)

    assert.equal(extended.paused, true)
    assert.deepEqual(
      extended.items.map((item) => item.text),
      [waiting.text, following.text],
    )
    const second = extended.items[1]

    assert.ok(second)
    const removed = await callSocket(again, crypto.randomUUID(), "unqueue", [
      { threadId, id: second.id },
    ])

    assert.equal(removed.success, true, removed.error ?? "Unable to remove queued message")
    assert.deepEqual(await queue(again), pending)
    // A turn without a user event is invisible to replay. Inspect its owning table as well.
    const turns = () =>
      storage.exec("SELECT id FROM turns WHERE thread_id = ? ORDER BY id", threadId)
    const recoveredTurns = await turns()

    await storage.exec(`CREATE TRIGGER runtime_fail_resume BEFORE INSERT ON events
      WHEN NEW.type = 'user_msg' AND NEW.client_id = 'runtime-waiting'
      BEGIN SELECT RAISE(ABORT, 'runtime fixture: resumed user event failed'); END`)

    try {
      const failed = await callSocket(again, crypto.randomUUID(), "resumeQueue", [{ threadId }])

      assert.equal(failed.success, false, "the injected write failure must reject resume")
      const afterFailure = {
        queue: await queue(again),
        replay: await replay(again, delta.cursor),
        turns: await turns(),
      }

      assert.deepEqual(
        afterFailure,
        {
          queue: pending,
          replay: { events: [], cursor: delta.cursor, window: null },
          turns: recoveredTurns,
        },
        "a failed resume must leave the same item retryable, with no events or orphan turn",
      )
    } finally {
      await storage.exec("DROP TRIGGER runtime_fail_resume")
    }

    // Break only the post-commit queue snapshot. Remove the unreadable fixture row at closure
    // so it cannot enter the next drain and a stranded, undispatched turn cannot pass the check.
    await storage.exec(`CREATE TRIGGER runtime_break_snapshot AFTER DELETE ON queued
      WHEN OLD.client_id = 'runtime-waiting' BEGIN
        INSERT INTO queued (thread_id, text, client_id, position, created_at, attachments)
        VALUES (OLD.thread_id, '', 'runtime-unreadable', 1, 0, 'not JSON'); END`)
    await storage.exec(`CREATE TRIGGER runtime_clear_snapshot AFTER UPDATE OF ended_at ON turns
      WHEN NEW.ended_at IS NOT NULL BEGIN DELETE FROM queued
        WHERE client_id = 'runtime-unreadable' AND thread_id = NEW.thread_id; END`)

    try {
      await rpc(again, "resumeQueue", { threadId })
    } finally {
      await storage.exec("DROP TRIGGER runtime_break_snapshot")
      await storage.exec("DROP TRIGGER runtime_clear_snapshot")
    }

    const resumed = await replay(again, delta.cursor)
    const userMessages = resumed.events.filter((record) => record.event.type === "user_msg")

    assert.equal(userMessages.length, 1)
    const [fresh] = userMessages

    assert.ok(fresh)
    assert.deepEqual(fresh.event, {
      type: "user_msg",
      text: waiting.text,
      clientId: waiting.clientId,
      ownerAuthored: true,
    })
    assert.notEqual(fresh.turnId, turnId)
    assert.deepEqual(await queue(again), { items: [], paused: false })
    await rpc(again, "resumeQueue", { threadId })
    assert.deepEqual(await rpc(again, "send", waiting), { turnId: fresh.turnId })
    assert.deepEqual(await replay(again, delta.cursor), resumed)
    assert.deepEqual(await turns(), [...recoveredTurns, { id: fresh.turnId }])
    assert.deepEqual(await queue(again), { items: [], paused: false })
    console.log("PASS failed queue resume rolls back and retries start exactly one turn")
    console.log(
      "PASS failed closure, expired approval, paused queue and idempotent reconnect after BotAgent eviction",
    )
  } finally {
    for (const socket of sockets) socket.close(1000, "Recovery finished")
  }
}
