import assert from "node:assert/strict"

import { AttachmentRef } from "@vex/core/attachments/schema"
import { ThreadReplay } from "@vex/core/chat/history-schema"
import type { Miniflare } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE } from "./worker-harness"

/** Sends a stored file on idle threads, with and without text, through the real BotAgent. */
export async function checkNormalSend(mf: Miniflare, name: string, authorization: string) {
  const worker = await mf.getWorker(FIXTURE.worker)
  const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", { name })
  const headers = { Authorization: authorization, Origin: FIXTURE.origin }
  const upload = await worker.fetch(`${FIXTURE.origin}/api/attachments?name=notes.txt`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "text/plain" },
    body: "Meeting notes",
  })

  assert.equal(upload.status, 201)
  const file = AttachmentRef.parse(await upload.json())
  const response = await worker.fetch(`${FIXTURE.origin}/agents/bot-agent/${name}`, {
    headers: { ...headers, Upgrade: "websocket" },
  })

  assert.equal(response.status, 101)
  const socket = response.webSocket

  assert.ok(socket)
  socket.accept()

  try {
    for (const [text, title] of [
      ["Read these notes\nPlease summarize.", "Read these notes"],
      ["", "notes.txt"],
    ] as const) {
      const [row] = await storage.exec(
        "INSERT INTO threads(created_at) VALUES (?) RETURNING id",
        Date.now(),
      )
      const { id: threadId } = z.object({ id: z.int().positive() }).parse(row)
      const clientId = crypto.randomUUID()
      const input = {
        threadId,
        clientId,
        text,
        attachments: [{ ...file, name: "client-name.txt", size: 1 }],
      }
      const sent = await callSocket(socket, crypto.randomUUID(), "send", [input])

      assert.equal(sent.success, true, sent.error ?? "Send failed")
      const { turnId } = z.object({ turnId: z.int().positive() }).parse(sent.result)
      const replay = await callSocket(socket, crypto.randomUUID(), "subscribe", [
        { threadId, fromSeq: 0 },
      ])

      assert.equal(replay.success, true, replay.error ?? "Replay failed")
      const messages = ThreadReplay.parse(replay.result).events.filter(
        (record) => record.event.type === "user_msg",
      )

      assert.equal(messages.length, 1)
      assert.equal(messages[0]?.turnId, turnId)
      assert.deepEqual(messages[0]?.event, {
        type: "user_msg",
        text,
        clientId,
        attachments: [file],
      })
      assert.deepEqual(await storage.exec("SELECT title FROM threads WHERE id = ?", threadId), [
        { title },
      ])
      assert.deepEqual(
        await storage.exec(
          "SELECT text, attachments FROM messages WHERE turn_id = ? AND role = 'user'",
          turnId,
        ),
        [{ text, attachments: JSON.stringify([file]) }],
      )
    }

    console.log("PASS normal Send preserves user text and stored attachments and titles the thread")
  } finally {
    socket.close(1000, "Normal Send finished")
  }
}
