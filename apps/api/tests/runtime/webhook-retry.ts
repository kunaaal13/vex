import assert from "node:assert/strict"
import { createHash, createHmac } from "node:crypto"

import type { Miniflare } from "miniflare"

import { FIXTURE } from "./worker-harness"

/** Exercises a partial linked webhook fan-out against real local Durable Objects. */
export async function checkWebhookRetry(
  mf: Miniflare,
  user: string,
  first: number,
  second: number,
  authorization: string,
) {
  const worker = await mf.getWorker(FIXTURE.worker)
  const ids = [first, second].toSorted((a, b) => a - b)
  const [sourceId, targetId] = ids

  assert.ok(sourceId && targetId)
  const sockets = []

  for (const id of ids) {
    const res = await worker.fetch(`${FIXTURE.origin}/agents/bot-agent/${user}:${id}`, {
      headers: { Authorization: authorization, Origin: FIXTURE.origin, Upgrade: "websocket" },
    })

    assert.equal(res.status, 101)
    assert.ok(res.webSocket)
    res.webSocket.accept()
    sockets.push(res.webSocket)
  }

  try {
    const source = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", {
      name: `${user}:${sourceId}`,
    })
    const target = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "BotAgent", {
      name: `${user}:${targetId}`,
    })
    const hub = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", { name: user })
    const now = Date.now()
    const secret = "runtime-webhook-secret-0123456789"
    const signing = "runtime-signing-secret-0123456789"
    const hash = createHash("sha256").update(secret).digest("hex")
    const threadIds: number[] = []

    for (const storage of [source, target]) {
      const [thread] = await storage.exec(
        "INSERT INTO threads(created_at) VALUES (?) RETURNING id",
        now,
      )
      const id = Number(thread?.id)

      threadIds.push(id)
      await storage.exec("INSERT INTO turns(thread_id, started_at) VALUES (?, ?)", id, now)
      await storage.exec(
        `INSERT INTO chat_links(thread_id, kind, ref, url, source, created_at, updated_at)
        VALUES (?, 'github_issue', 'fixture/repo#42', 'https://github.com/fixture/repo/issues/42', 'user', ?, ?)`,
        id,
        now,
        now,
      )
    }

    const [sourceThread, targetThread] = threadIds

    await hub.exec(
      "INSERT INTO chat_link_keys (key, bot_id, thread_id) VALUES (?, ?, ?), (?, ?, ?)",
      "github:fixture/repo#42",
      sourceId,
      sourceThread,
      "github:fixture/repo#42",
      targetId,
      targetThread,
    )
    const [hook] = await source.exec(
      `INSERT INTO webhooks(name, instruction, secret_hash, thread_id, created_at, signing_secret, preset)
      VALUES ('fixture', 'fixture', ?, ?, ?, ?, 'github') RETURNING id`,
      hash,
      sourceThread,
      now,
      signing,
    )

    const hookId = Number(hook?.id)

    assert.ok(hookId)
    await target.exec(`CREATE TRIGGER runtime_fail_link_receipt BEFORE INSERT ON link_delivery_receipts
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`)
    const body = JSON.stringify({
      action: "created",
      issue: {
        number: 42,
        title: "issue",
        state: "open",
        html_url: "https://github.com/fixture/repo/issues/42",
      },
      comment: {
        body: "please check",
        html_url: "https://github.com/fixture/repo/issues/42#issuecomment-1",
        author_association: "OWNER",
        user: { login: "owner" },
      },
      repository: { full_name: "fixture/repo" },
    })
    const signature = createHmac("sha256", signing).update(body).digest("hex")
    const send = (delivery = "runtime-delivery") =>
      worker.fetch(`${FIXTURE.origin}/hooks/${user}/${sourceId}/${hookId}/${secret}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-event": "issue_comment",
          "x-github-delivery": delivery,
          "x-hub-signature-256": `sha256=${signature}`,
        },
        body,
      })
    const failed = await send()

    assert.equal(failed.status, 409)
    assert.equal(
      (await source.exec("SELECT * FROM queued WHERE thread_id = ?", sourceThread)).length,
      1,
    )
    assert.equal(
      (await target.exec("SELECT * FROM queued WHERE thread_id = ?", targetThread)).length,
      0,
    )
    assert.equal(
      (await source.exec("SELECT * FROM webhook_receipts WHERE webhook_id = ?", hookId)).length,
      0,
    )
    await target.exec("DROP TRIGGER runtime_fail_link_receipt")
    await hub.exec(
      "DELETE FROM chat_link_keys WHERE bot_id = ? AND thread_id = ?",
      targetId,
      targetThread,
    )
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "BotAgent", {
      name: `${user}:${sourceId}`,
      webSockets: "close",
    })
    const retried = await send()

    assert.equal(retried.status, 202)
    assert.equal(
      (await source.exec("SELECT * FROM queued WHERE thread_id = ?", sourceThread)).length,
      1,
    )
    assert.equal(
      (await target.exec("SELECT * FROM queued WHERE thread_id = ?", targetThread)).length,
      1,
    )
    assert.equal((await send()).status, 200)

    await source.exec("DELETE FROM queued WHERE thread_id = ?", sourceThread)
    await target.exec("DELETE FROM queued WHERE thread_id = ?", targetThread)
    await hub.exec(
      "INSERT INTO chat_link_keys (key, bot_id, thread_id) VALUES (?, ?, ?)",
      "github:fixture/repo#42",
      targetId,
      targetThread,
    )
    await target.exec(`CREATE TRIGGER runtime_fail_link_receipt BEFORE INSERT ON link_delivery_receipts
      BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`)
    assert.equal((await send("runtime-unlink")).status, 409)
    await target.exec("DROP TRIGGER runtime_fail_link_receipt")
    await target.exec("DELETE FROM chat_links WHERE thread_id = ?", targetThread)
    await hub.exec(
      "DELETE FROM chat_link_keys WHERE bot_id = ? AND thread_id = ?",
      targetId,
      targetThread,
    )
    assert.equal((await send("runtime-unlink")).status, 202)
    assert.equal(
      (await source.exec("SELECT * FROM queued WHERE thread_id = ?", sourceThread)).length,
      1,
    )
    assert.equal(
      (await target.exec("SELECT * FROM queued WHERE thread_id = ?", targetThread)).length,
      0,
    )

    console.log(
      "PASS linked webhook retries a partial two-bot delivery after eviction and index change",
    )
  } finally {
    for (const socket of sockets) socket.close(1000, "fixture finished")
  }
}
