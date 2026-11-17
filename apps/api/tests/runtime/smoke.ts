import assert from "node:assert/strict"

import { z } from "zod"

import { checkNormalSend } from "./normal-send"
import { checkRecovery } from "./recovery"
import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, startWorker } from "./worker-harness"

const directory = process.env.VEX_RUNTIME_DIRECTORY

if (!directory) throw new Error("Run this smoke test through bun run test:runtime")

const { mf, worker, db, outbound, backgroundErrors } = await startWorker(directory)
const sockets = new Set<RuntimeSocket>()

try {
  const anonymous = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { redirect: "manual" })

  assert.equal(anonymous.status, 401)
  await anonymous.text()
  console.log("PASS anonymous auth gate through the actual Worker")

  const signup = await worker.fetch(`${FIXTURE.origin}/api/auth/sign-up/email`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json", Origin: FIXTURE.origin },
    body: JSON.stringify({
      name: "Runtime owner",
      email: FIXTURE.email,
      password: FIXTURE.password,
      inviteCode: FIXTURE.setupCode,
    }),
  })

  assert.equal(signup.status, 200, await signup.clone().text())

  const signed = z
    .object({ token: z.string(), user: z.object({ id: z.string() }) })
    .parse(await signup.json())
  const headers = { Authorization: `Bearer ${signed.token}`, Origin: FIXTURE.origin }
  const session = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
    headers,
    redirect: "manual",
  })
  const identity = z
    .object({ id: z.string(), email: z.string(), role: z.string() })
    .parse(await session.json())

  assert.equal(session.status, 200)
  assert.equal(identity.id, signed.user.id)
  assert.equal(identity.email, FIXTURE.email)
  assert.equal(identity.role, "owner")
  console.log("PASS real Better Auth signup, bearer session and owner role in local D1")

  const memoryResponse = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, {
    headers,
    redirect: "manual",
  })

  assert.equal(memoryResponse.status, 200, await memoryResponse.clone().text())
  assert.deepEqual(await memoryResponse.json(), { body: "", updatedAt: null })
  console.log("PASS actual UserHub initialization and migrated SQLite memory read")

  const Memory = z.object({ body: z.string(), updatedAt: z.number().int().nullable() })
  const save = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, {
    method: "PUT",
    redirect: "manual",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ body: "Durable local smoke memory", expectedUpdatedAt: null }),
  })
  const saved = z.object({ status: z.literal("saved"), memory: Memory }).parse(await save.json())

  assert.equal(save.status, 200)
  assert.equal(saved.memory.body, "Durable local smoke memory")
  assert.notEqual(saved.memory.updatedAt, null)

  const stale = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, {
    method: "PUT",
    redirect: "manual",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ body: "Must not replace the saved value", expectedUpdatedAt: null }),
  })

  assert.deepEqual(await stale.json(), { status: "conflict", memory: saved.memory })
  console.log("PASS HTTP memory save and stale-revision rejection")

  for (const [path, auth, status] of [
    [`/agents/user-hub/${identity.id}`, false, 401],
    ["/agents/user-hub/another-account", true, 403],
    [`/agents/bot-agent/${identity.id}:999999`, true, 404],
  ] as const) {
    const requestHeaders: Record<string, string> = { Upgrade: "websocket" }

    if (auth) requestHeaders.Authorization = headers.Authorization

    const denied = await worker.fetch(`${FIXTURE.origin}${path}`, {
      headers: requestHeaders,
      redirect: "manual",
    })

    assert.equal(denied.status, status, path)
    await denied.text()
  }

  const devSignIn = await worker.fetch(`${FIXTURE.origin}/api/dev/sign-in`, {
    method: "POST",
    headers,
    redirect: "manual",
  })

  assert.equal(devSignIn.status, 404)
  await devSignIn.text()
  console.log("PASS anonymous/foreign/unknown-agent socket gates and closed development bootstrap")

  const socketResponse = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${identity.id}`, {
    headers: { ...headers, Upgrade: "websocket" },
    redirect: "manual",
  })

  assert.equal(socketResponse.status, 101)
  const socket = socketResponse.webSocket

  assert.ok(socket)
  sockets.add(socket)
  socket.accept()

  const roster = await callSocket(socket, "before-eviction", "listBots")
  const Bots = z.array(z.object({ id: z.number().int(), kind: z.string() }))

  assert.equal(roster.success, true)
  const before = Bots.parse(roster.result)

  assert.equal(before.filter((bot) => bot.kind === "vector").length, 1)
  const invalid = await callSocket(socket, "invalid-input", "setUserMemory", [{ body: 42 }])

  assert.equal(invalid.success, false)
  assert.ok(invalid.error)
  console.log("PASS real WebSocket callable dispatch and input validation")

  sockets.delete(socket)
  socket.close(1000, "Eviction fixture")
  await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
    name: identity.id,
    webSockets: "close",
  })

  const persisted = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, {
    headers,
    redirect: "manual",
  })

  assert.equal(persisted.status, 200)
  assert.deepEqual(await persisted.json(), saved.memory)

  const reopened = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${identity.id}`, {
    headers: { ...headers, Upgrade: "websocket" },
    redirect: "manual",
  })

  assert.equal(reopened.status, 101)
  const reopenedSocket = reopened.webSocket

  assert.ok(reopenedSocket)
  sockets.add(reopenedSocket)
  reopenedSocket.accept()

  const after = await callSocket(reopenedSocket, "after-eviction", "listBots")

  assert.equal(after.success, true)
  assert.deepEqual(Bots.parse(after.result), before)
  console.log(
    "PASS durable memory and idempotent roster across actual UserHub eviction/reinitialization",
  )

  const vector = before.find((bot) => bot.kind === "vector")

  assert.ok(vector)
  const botName = `${identity.id}:${vector.id}`

  await checkRecovery(mf, botName, headers.Authorization)
  // Admit the user messages, but stop before attachment handling fetches model metadata.
  await db
    .prepare("INSERT INTO user_limits (user_id, turns_per_month) VALUES (?, 0)")
    .bind(identity.id)
    .run()
  await checkNormalSend(mf, botName, headers.Authorization)

  await db.prepare("UPDATE user_limits SET disabled = 1 WHERE user_id = ?").bind(identity.id).run()

  const disabled = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
    headers,
    redirect: "manual",
  })

  assert.equal(disabled.status, 401)
  await disabled.text()
  const disabledSocket = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${identity.id}`, {
    headers: { ...headers, Upgrade: "websocket" },
    redirect: "manual",
  })

  assert.equal(disabledSocket.status, 401)
  await disabledSocket.text()
  console.log(
    "PASS account disablement blocks existing session credentials on HTTP and socket admission",
  )
} finally {
  try {
    for (const socket of sockets) socket.close(1000, "Smoke finished")
  } finally {
    await mf.dispose()
  }

  assert.deepEqual(outbound, [], "The Worker attempted external network access")
  assert.deepEqual(backgroundErrors, [], "The Worker reported background errors")
}
