import assert from "node:assert/strict"
import { createHmac } from "node:crypto"
import { mkdtemp } from "node:fs/promises"
import { join } from "node:path"

import { Routine } from "@vex/core/routines/schema"
import { InstallTemplateResult, TemplateListing } from "@vex/core/templates/template-schema"
import { Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { checkAccountUsageShards } from "./account-usage-shards"
import { checkAttachmentGc } from "./attachment-gc"
import { checkAttentionTools } from "./attention-tools"
import { checkConnections } from "./connections"
import { checkConnectorCredit } from "./connector-credit"
import { checkCredentialRotation } from "./credential-rotation"
import { checkDeskDecisions } from "./desk-decisions"
import { checkGitHubAutomation } from "./github-automation"
import { checkGitHubCi } from "./github-ci"
import { checkManagedComputer } from "./managed-computer"
import { checkMonthlyArchive } from "./monthly-archive"
import { checkDelegationAttachments, checkNormalSend } from "./normal-send"
import { checkObsidian } from "./obsidian"
import { checkPaidBuyer } from "./paid-buyer"
import { checkPermissionGate } from "./permission-gate"
import { checkRecovery } from "./recovery"
import { checkRunnerPairing } from "./runner-pairing"
import { checkSecurity } from "./security"
import { callSocket, type RuntimeSocket } from "./socket"
import { checkWaitlistShards } from "./waitlist-shards"
import { checkWebPush } from "./web-push"
import { checkWebQuotaRollover } from "./web-quota-rollover"
import { checkWebhookRetry } from "./webhook-retry"
import { FIXTURE, seedOwnerSession, startWorker, tokenHash } from "./worker-harness"

/** How long a socket close or broadcast may take after the request that causes it. */
const SOCKET_EVENT_BUDGET_MS = 5_000

const directory = process.env.VEX_RUNTIME_DIRECTORY

if (!directory) throw new Error("Run this smoke test through bun run test:runtime")

await checkAttachmentGc(await mkdtemp(join(directory, "attachment-gc-")))
await checkPaidBuyer(await mkdtemp(join(directory, "buyer-")))
await checkConnections(await mkdtemp(join(directory, "connections-")))
await checkConnectorCredit(await mkdtemp(join(directory, "connector-credit-")))
await checkSecurity(await mkdtemp(join(directory, "security-")))
await checkCredentialRotation(await mkdtemp(join(directory, "credential-rotation-")))
await checkRunnerPairing(await mkdtemp(join(directory, "runner-pairing-")))
await checkManagedComputer(await mkdtemp(join(directory, "managed-computer-")))
await checkObsidian(await mkdtemp(join(directory, "obsidian-")))
await checkDeskDecisions(await mkdtemp(join(directory, "desk-decisions-")))
await checkAttentionTools(await mkdtemp(join(directory, "attention-tools-")))
await checkGitHubAutomation(await mkdtemp(join(directory, "github-automation-")))
await checkGitHubCi(await mkdtemp(join(directory, "github-ci-")))
await checkWebPush(await mkdtemp(join(directory, "web-push-")))
await checkWebQuotaRollover()
await checkMonthlyArchive(await mkdtemp(join(directory, "monthly-archive-")))
await checkAccountUsageShards(await mkdtemp(join(directory, "account-usage-")))
await checkWaitlistShards()

const { mf, worker, db, outbound, backgroundErrors } = await startWorker(
  directory,
  undefined,
  async (request) => {
    const url = new URL(request.url)

    if (
      request.method !== "POST" ||
      url.href !== "https://api.workos.com/user_management/sessions/revoke"
    )
      return null

    assert.deepEqual(await request.json(), { session_id: "renewable_session_smoke" })

    return new RuntimeResponse(null, { status: 204 })
  },
)
const sockets = new Set<RuntimeSocket>()

try {
  const anonymous = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { redirect: "manual" })

  assert.equal(anonymous.status, 401)
  await anonymous.text()
  console.log("PASS anonymous auth gate through the actual Worker")

  const frame = await worker.fetch(`${FIXTURE.origin}/view-frame`, { redirect: "manual" })

  assert.equal(frame.status, 200)
  assert.match(frame.headers.get("Content-Security-Policy") ?? "", /sandbox allow-scripts/)
  assert.match(await frame.text(), /postMessage/)
  console.log("PASS html attachment frame is served with an opaque origin")

  const welcomePost = await worker.fetch(`${FIXTURE.origin}/welcome`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: FIXTURE.origin },
    body: "email=buyer%40example.test",
  })

  assert.equal(welcomePost.status, 503)
  assert.match(await welcomePost.text(), /The payment check did not answer/)
  assert.deepEqual(outbound, [], "Invalid welcome configuration must stop before contacting Whop")
  console.log("PASS welcome reports unavailable when the paid WorkOS invitation issuer is missing")

  const token = await seedOwnerSession(db, {
    userId: "user_smoke_owner",
    email: FIXTURE.email,
    token: FIXTURE.token,
  })
  const cleanupAt = Date.now()

  await db.batch([
    db
      .prepare(`INSERT INTO workos_sessions
        (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at, redeem_by)
        VALUES ('expired', 'user_smoke_owner', 'old', 'fixture', 0, 0, NULL),
               ('expired-ticket', 'user_smoke_owner', 'old', 'fixture', 0, ?, 0)`)
      .bind(cleanupAt + 60_000),
    db
      .prepare(
        "INSERT INTO workos_revocations VALUES ('old-revocation', 'session', 0), ('active-revocation', 'session', ?)",
      )
      .bind(cleanupAt),
  ])
  const capacity = await worker.scheduled({
    cron: "27 3 * * *",
    scheduledTime: new Date(cleanupAt),
  })

  assert.equal(capacity.outcome, "ok")
  assert.equal(await db.prepare("SELECT COUNT(*) AS n FROM workos_sessions").first("n"), 1)
  assert.equal(
    await db.prepare("SELECT workos_id FROM workos_revocations").first("workos_id"),
    "active-revocation",
  )
  console.log("PASS scheduled Worker checks D1 and prunes only expired WorkOS state")

  const headers = { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin }
  const foreignSocket = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/user_smoke_owner`, {
    headers: {
      Upgrade: "websocket",
      Origin: "https://example.test",
      Cookie: `vex_session=${token}`,
    },
    redirect: "manual",
  })

  assert.equal(foreignSocket.status, 403)
  await foreignSocket.text()
  console.log("PASS a foreign origin cannot open a socket with a browser session cookie")

  const session = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
    headers,
    redirect: "manual",
  })
  const identity = z
    .object({
      id: z.string(),
      email: z.string(),
      role: z.string(),
      cloudCliAvailable: z.literal(false),
    })
    .parse(await session.json())

  assert.equal(session.status, 200)
  assert.equal(identity.id, "user_smoke_owner")
  assert.equal(identity.email, FIXTURE.email)
  assert.equal(identity.role, "owner")
  console.log("PASS seeded WorkOS session, bearer identity and owner role in local D1")

  const displayName = "Synthetic Display Name"
  const namePath = `${FIXTURE.origin}/api/v1/account/name`
  const anonymousRename = await worker.fetch(namePath, {
    method: "PATCH",
    redirect: "manual",
    headers: { Origin: FIXTURE.origin, "Content-Type": "application/json" },
    body: JSON.stringify({ name: displayName }),
  })

  assert.equal(anonymousRename.status, 401)
  await anonymousRename.text()

  const emailRename = await worker.fetch(namePath, {
    method: "PATCH",
    redirect: "manual",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ name: FIXTURE.email }),
  })

  assert.equal(emailRename.status, 400)
  await emailRename.text()

  const rename = await worker.fetch(namePath, {
    method: "PATCH",
    redirect: "manual",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ name: `  ${displayName}  ` }),
  })

  assert.equal(rename.status, 200)
  assert.deepEqual(await rename.json(), { name: displayName })

  const renamed = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
    headers,
    redirect: "manual",
  })

  assert.equal(renamed.status, 200)

  const renamedIdentity = z.object({ name: z.string() }).parse(await renamed.json())

  assert.equal(renamedIdentity.name, displayName)
  console.log("PASS account name gate rejects anonymous and email-like names and persists a trim")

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
  console.log("PASS anonymous/foreign/unknown-agent socket gates and no development bootstrap")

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

  const gallery = await worker.fetch(`${FIXTURE.origin}/api/v1/templates`, { headers })

  assert.equal(gallery.status, 200)
  const templates = TemplateListing.array().parse(await gallery.json())

  let fixtureBotId = 0

  for (const [templateId, name, time] of [
    ["market-brief", "Market Brief", "09:00"],
    ["trend-to-draft", "Trend to Draft", "08:30"],
  ] as const) {
    const template = templates.find((entry) => entry.id === templateId)

    assert.equal(template?.source, "builtin")
    const install = await callSocket(reopenedSocket, `install-${templateId}`, "installTemplate", [
      { templateId, timezone: "Asia/Kolkata" },
    ])

    assert.equal(install.success, true, install.error ?? `Could not install ${name}`)
    const installed = InstallTemplateResult.parse(install.result)

    fixtureBotId = installed.bot.id
    const routineResponse = await worker.fetch(
      `${FIXTURE.origin}/api/v1/bots/${installed.bot.id}/routines`,
      { headers },
    )

    assert.equal(installed.bot.name, name)
    assert.equal(routineResponse.status, 200)
    const routines = Routine.array().parse(await routineResponse.json())

    assert.equal(routines.length, 1)
    assert.equal(routines[0]?.paused, true)
    assert.equal(routines[0]?.timezone, "Asia/Kolkata")
    assert.deepEqual(routines[0]?.schedule, { kind: "weekly", day: 1, time })
    console.log(`PASS ${name} installs from the gallery with its weekly routine paused`)
  }

  const vector = before.find((bot) => bot.kind === "vector")

  assert.ok(vector)
  const botName = `${identity.id}:${vector.id}`

  await checkWebhookRetry(mf, identity.id, vector.id, fixtureBotId, headers.Authorization)
  await checkDelegationAttachments(mf, `${identity.id}:90000`)
  await checkRecovery(mf, botName, headers.Authorization)
  await checkPermissionGate(mf, botName, headers.Authorization)
  // Admit the user messages, but stop before attachment handling fetches model metadata.
  await db
    .prepare("INSERT INTO user_limits (user_id, turns_per_month) VALUES (?, 0)")
    .bind(identity.id)
    .run()
  await checkNormalSend(mf, botName, headers.Authorization)

  const otherToken = "second-session-token-0123456789abcdefghijkl"
  const shortToken = "shorter-session-token-0123456789abcdefghijk"
  const renewableToken = "renewal-session-token-0123456789abcdefghijk"
  const webhookToken = "webhook-session-token-0123456789abcdefghijk"
  const otherHeaders = { Authorization: `Bearer ${otherToken}`, Origin: FIXTURE.origin }
  const firstHash = await tokenHash(token)
  const otherHash = await tokenHash(otherToken)
  const shortHash = await tokenHash(shortToken)
  const renewableHash = await tokenHash(renewableToken)
  const webhookHash = await tokenHash(webhookToken)
  const addSession = db.prepare(
    "INSERT INTO workos_sessions (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at) VALUES (?, ?, ?, 'sealed_smoke', ?, ?)",
  )
  const now = Date.now()
  const shortExpiry = now + 3000

  await db.batch([
    addSession.bind(
      otherHash,
      identity.id,
      "other_session_smoke",
      now + 3_600_000,
      now + 86_400_000,
    ),
    addSession.bind(shortHash, identity.id, "short_session_smoke", now + 3_600_000, shortExpiry),
    addSession.bind(
      webhookHash,
      identity.id,
      "webhook_session_smoke",
      now + 3_600_000,
      now + 86_400_000,
    ),
    addSession.bind(
      renewableHash,
      identity.id,
      "renewable_session_smoke",
      shortExpiry,
      now + 86_400_000,
    ),
  ])

  const openAdditionalSocket = async (credential: string) => {
    const url = `${FIXTURE.origin}/agents/user-hub/${identity.id}?_pk=${crypto.randomUUID()}`
    const response = await worker.fetch(url, {
      headers: {
        Authorization: `Bearer ${credential}`,
        Origin: FIXTURE.origin,
        Upgrade: "websocket",
      },
      redirect: "manual",
    })

    assert.equal(response.status, 101)
    const additional = response.webSocket

    assert.ok(additional)
    sockets.add(additional)
    additional.accept()

    return additional
  }

  const otherSocket = await openAdditionalSocket(otherToken)
  const expiring = await openAdditionalSocket(shortToken)
  const renewable = await openAdditionalSocket(renewableToken)
  const renewableSender = await openAdditionalSocket(renewableToken)
  const beforeExpiry = await callSocket(expiring, "before-expiry", "listBots")
  const beforeRenewal = await callSocket(renewable, "before-renewal", "listBots")

  assert.equal(beforeExpiry.success, true)
  assert.equal(beforeRenewal.success, true)
  const expired = Promise.withResolvers<number>()
  const needsRenewal = Promise.withResolvers<number>()
  const senderNeedsRenewal = Promise.withResolvers<number>()
  const liveUpdate = Promise.withResolvers<void>()
  const permissionUpdate = '{"type":"permissions-changed"}'
  const expiredUpdates: string[] = []
  const renewalUpdates: string[] = []

  expiring.addEventListener("close", (event) => expired.resolve(event.code), { once: true })
  expiring.addEventListener("message", (event) => {
    if (event.data === permissionUpdate) expiredUpdates.push(event.data)
  })
  renewable.addEventListener("close", (event) => needsRenewal.resolve(event.code), { once: true })
  renewable.addEventListener("message", (event) => {
    if (event.data === permissionUpdate) renewalUpdates.push(event.data)
  })
  renewableSender.addEventListener("close", (event) => senderNeedsRenewal.resolve(event.code), {
    once: true,
  })
  otherSocket.addEventListener("message", (event) => {
    if (event.data === permissionUpdate) liveUpdate.resolve()
  })
  await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
    name: identity.id,
    webSockets: "hibernate",
  })
  await db
    .prepare("UPDATE workos_sessions SET access_expires_at = ? WHERE token_hash = ?")
    .bind(now + 3_600_000, renewableHash)
    .run()
  await Bun.sleep(Math.max(0, shortExpiry - Date.now() + 25))

  const expiredWrite = "This expired socket must never write to memory."

  await assert.rejects(
    callSocket(renewableSender, "expired-access-write", "setUserMemory", [{ body: expiredWrite }]),
    /Socket closed/,
  )
  assert.equal(await senderNeedsRenewal.promise, 1012)
  const afterExpiredWrite = await worker.fetch(`${FIXTURE.origin}/api/v1/user-memory`, { headers })

  assert.equal(afterExpiredWrite.status, 200)
  assert.equal((await afterExpiredWrite.text()).includes(expiredWrite), false)

  const update = await callSocket(otherSocket, "broadcast-after-expiry", "addStandingPermission", [
    { effect: "allow", policy: "Always allow saving skills" },
  ])

  assert.equal(update.success, true, update.error ?? "The permission change did not broadcast")
  assert.equal(
    await Promise.race([liveUpdate.promise.then(() => true), Bun.sleep(SOCKET_EVENT_BUDGET_MS)]),
    true,
  )
  assert.equal(
    await Promise.race([expired.promise, Bun.sleep(SOCKET_EVENT_BUDGET_MS).then(() => 0)]),
    1008,
  )
  assert.deepEqual(expiredUpdates, [])
  assert.equal(
    await Promise.race([needsRenewal.promise, Bun.sleep(SOCKET_EVENT_BUDGET_MS).then(() => 0)]),
    1012,
  )
  assert.deepEqual(renewalUpdates, [])
  const renewed = await openAdditionalSocket(renewableToken)
  const renewedRoster = await callSocket(renewed, "after-renewal", "listBots")

  assert.equal(renewedRoster.success, true)
  console.log(
    "PASS expired sockets receive no broadcasts and a renewed credential can reopen its socket",
  )

  const invalidated = Promise.withResolvers<number>()

  reopenedSocket.addEventListener("close", (event) => invalidated.resolve(event.code), {
    once: true,
  })
  await db
    .prepare("UPDATE workos_sessions SET access_expires_at = 0 WHERE token_hash = ?")
    .bind(firstHash)
    .run()
  const failedRefresh = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { headers })

  assert.equal(failedRefresh.status, 401, await failedRefresh.text())
  assert.equal(
    await Promise.race([invalidated.promise, Bun.sleep(SOCKET_EVENT_BUDGET_MS).then(() => 0)]),
    1008,
  )
  const otherAfterRefresh = await callSocket(otherSocket, "other-after-refresh", "listBots")

  assert.equal(otherAfterRefresh.success, true)
  console.log(
    "PASS a terminal session refresh closes its idle socket and keeps the other session live",
  )

  const signedOutSocket = Promise.withResolvers<number>()

  renewed.addEventListener("close", (event) => signedOutSocket.resolve(event.code), { once: true })
  const signOut = await worker.fetch(`${FIXTURE.origin}/api/auth/sign-out`, {
    method: "POST",
    headers: { Authorization: `Bearer ${renewableToken}`, Origin: FIXTURE.origin },
  })

  assert.equal(signOut.status, 200)
  assert.deepEqual(await signOut.json(), { signedOut: true })
  assert.equal(
    await Promise.race([signedOutSocket.promise, Bun.sleep(SOCKET_EVENT_BUDGET_MS).then(() => 0)]),
    1008,
  )
  const otherAfterSignOut = await callSocket(otherSocket, "other-after-sign-out", "listBots")

  assert.equal(otherAfterSignOut.success, true)
  console.log("PASS one device can sign out while a separate session keeps its socket")

  const revokedSocket = await openAdditionalSocket(webhookToken)
  const beforeRevocation = await callSocket(revokedSocket, "before-provider-revocation", "listBots")

  assert.equal(beforeRevocation.success, true)
  const revoked = Promise.withResolvers<number>()

  revokedSocket.addEventListener("close", (event) => revoked.resolve(event.code), { once: true })
  const timestamp = Date.now()
  const body = JSON.stringify({
    id: "event_runtime_revoked_session",
    event: "session.revoked",
    created_at: new Date(timestamp).toISOString(),
    data: { id: "webhook_session_smoke", user_id: identity.id, status: "revoked" },
  })
  const signature = createHmac("sha256", FIXTURE.workosWebhookSecret)
    .update(`${timestamp}.${body}`)
    .digest("hex")

  for (const id of ["provider-revocation", "provider-revocation-retry"]) {
    const response = await worker.fetch(`${FIXTURE.origin}/auth/workos/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "WorkOS-Signature": `t=${timestamp},v1=${signature}`,
      },
      body,
    })

    assert.equal(response.status, 204, await response.text())
    const rosterAfterRevocation = await callSocket(otherSocket, id, "listBots")

    assert.equal(rosterAfterRevocation.success, true)
  }

  assert.equal(
    await Promise.race([revoked.promise, Bun.sleep(SOCKET_EVENT_BUDGET_MS).then(() => 0)]),
    1008,
  )
  console.log("PASS a signed revocation and its retry close only ended sessions")

  await db.prepare("UPDATE user_limits SET disabled = 1 WHERE user_id = ?").bind(identity.id).run()

  const disabled = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
    headers: otherHeaders,
    redirect: "manual",
  })

  assert.equal(disabled.status, 401)
  await disabled.text()
  const disabledSocket = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${identity.id}`, {
    headers: { ...otherHeaders, Upgrade: "websocket" },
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
