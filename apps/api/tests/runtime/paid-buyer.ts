import assert from "node:assert/strict"
import { createHmac } from "node:crypto"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import { ACCESS_CACHE_MS } from "@vex/server/usage/monthly-turns"
import { Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, startWorker, tokenHash } from "./worker-harness"

const EMAIL = "buyer@example.test"
const USER = "user_fixture_buyer"
const MANUAL_EMAIL = "manual@example.test"
const MANUAL_USER = "user_fixture_manual"
const MANUAL_CODE = "runtime-manual-code"
const PLAN = "plan_runtime_fixture"
const MEMBER = "mber_runtime_fixture"
const MEMBERSHIP = "mem_runtime_fixture"
const INVITE = "runtime-invitation-token"
const CODE = "runtime-authorization-code"
const OUTAGE_CODE = "runtime-authkit-outage"
const REPLY = "The buyer can use Vex."
/** How long another socket's close may take once the refunded account is refused on one socket. */
const CLOSE_BUDGET_MS = 5_000

const encode = (part: string) => Buffer.from(part).toString("base64url")

/** Mints a synthetic WorkOS access token whose signature the Worker must verify. */
async function workosToken() {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { ...algorithm, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["sign", "verify"],
  )
  const now = Math.floor(Date.now() / 1000)
  const kid = "runtime-signing-key"
  const mint = async (userId: string) => {
    const claims = {
      iss: "https://api.workos.com/",
      sub: userId,
      sid: `session_${userId}`,
      iat: now,
      auth_time: now,
      exp: now + 60 * 60,
    }
    const jwt = `${encode(JSON.stringify({ alg: "RS256", kid }))}.${encode(JSON.stringify(claims))}`
    const signature = await crypto.subtle.sign(
      algorithm.name,
      privateKey,
      new TextEncoder().encode(jwt),
    )

    return `${jwt}.${Buffer.from(signature).toString("base64url")}`
  }
  const key = await crypto.subtle.exportKey("jwk", publicKey)

  return {
    token: await mint(USER),
    manualToken: await mint(MANUAL_USER),
    jwks: { keys: [{ ...key, kid }] },
  }
}

/** Follows the paid buyer from checkout return to a first persisted Vector reply. */
export async function checkPaidBuyer(directory: string) {
  const { token, manualToken, jwks } = await workosToken()
  let invitationSent = false
  let billingLookups = 0
  let cancelled = false
  let billingUnavailable = false
  let onBillingOutage: (() => Promise<void>) | undefined
  let refundedAmount = "0.00"
  const started = Date.now() - 60_000
  const paidEnd = Date.now() + 86_400_000
  let periodEnd = paidEnd
  const workosReady = Promise.withResolvers<void>()
  let accepted = false
  let challenge: string | null = null
  const invite = {
    object: "invitation",
    id: "invitation_fixture_buyer",
    email: EMAIL,
    organization_id: null,
    inviter_user_id: "user_fixture_billing_issuer",
    token: INVITE,
  }
  const { mf, worker, db, outbound, backgroundErrors } = await startWorker(directory, {
    plan: PLAN,
    reply: REPLY,
    async respond(request) {
      const url = new URL(request.url)

      if (url.origin === "https://api.whop.com" && url.pathname === "/api/v1/members") {
        assert.equal(url.searchParams.get("query"), EMAIL)
        assert.equal(url.searchParams.get("membership_status"), "active")
        assert.equal(url.searchParams.get("variant_ids"), PLAN)
        assert.equal(request.headers.get("Api-Version-Date"), "2026-10-27-2")

        return RuntimeResponse.json({
          data: [{ id: MEMBER, email: EMAIL }],
          page_info: { has_next_page: false },
        })
      }

      if (url.origin === "https://api.whop.com" && url.pathname === "/api/v1/memberships") {
        billingLookups += 1

        if (billingUnavailable) {
          await onBillingOutage?.()

          return RuntimeResponse.json({}, { status: 503 })
        }

        assert.equal(url.searchParams.get("member_id"), MEMBER)
        assert.equal(url.searchParams.get("variant_id"), PLAN)
        assert.equal(url.searchParams.get("status"), null)

        return RuntimeResponse.json({
          data: [
            {
              id: MEMBERSHIP,
              member_id: MEMBER,
              variant_id: PLAN,
              current_period_start: new Date(started).toISOString(),
              current_period_end: new Date(periodEnd).toISOString(),
              cancel_at_period_end: cancelled,
            },
          ],
          page_info: { has_next_page: false },
        })
      }

      if (url.origin === "https://api.whop.com" && url.pathname === "/api/v1/payments") {
        assert.equal(url.searchParams.get("membership_id"), MEMBERSHIP)
        assert.equal(url.searchParams.get("variant_id"), PLAN)

        return RuntimeResponse.json({
          data: [
            {
              membership_id: MEMBERSHIP,
              status: "paid",
              paid_at: new Date(started).toISOString(),
              total: { amount: "29.00" },
              refunded_at: null,
              refunded_amount: { amount: refundedAmount },
            },
          ],
        })
      }

      if (url.origin !== "https://api.workos.com") return null

      switch (`${request.method} ${url.pathname}`) {
        case "GET /user_management/users":
          assert.equal(url.searchParams.get("email"), EMAIL)
          await workosReady.promise

          return RuntimeResponse.json({ data: [], list_metadata: {} })
        case "POST /user_management/invitations": {
          const body = z
            .object({ email: z.string(), inviter_user_id: z.string() })
            .parse(await request.json())

          assert.equal(body.email, EMAIL)
          assert.equal(body.inviter_user_id, invite.inviter_user_id)
          invitationSent = true

          return RuntimeResponse.json({ ...invite, state: "pending" })
        }

        case "GET /user_management/invitations":
          if (url.searchParams.get("email") === MANUAL_EMAIL) {
            return RuntimeResponse.json({
              data: [
                {
                  ...invite,
                  id: "invitation_manual",
                  email: MANUAL_EMAIL,
                  inviter_user_id: null,
                  state: "accepted",
                  accepted_user_id: MANUAL_USER,
                },
              ],
              list_metadata: {},
            })
          }

          assert.equal(url.searchParams.get("email"), EMAIL)

          return RuntimeResponse.json({
            data: accepted ? [{ ...invite, state: "accepted", accepted_user_id: USER }] : [],
            list_metadata: {},
          })
        case "POST /user_management/authenticate": {
          const body = z
            .object({ code: z.string(), code_verifier: z.string() })
            .parse(await request.json())
          const proof = await tokenHash(body.code_verifier)

          assert.equal(proof, challenge)

          if (body.code === OUTAGE_CODE) {
            return RuntimeResponse.json({ message: "AuthKit fixture outage" }, { status: 503 })
          }

          if (body.code === MANUAL_CODE) {
            return RuntimeResponse.json({
              user: {
                id: MANUAL_USER,
                email: MANUAL_EMAIL,
                email_verified: true,
                name: "Manual member",
              },
              access_token: manualToken,
              refresh_token: "runtime-manual-refresh-token",
              authentication_method: "Password",
            })
          }

          assert.equal(invitationSent, true)
          assert.equal(body.code, CODE)
          accepted = true

          return RuntimeResponse.json({
            user: { id: USER, email: EMAIL, email_verified: true, name: "Buyer" },
            access_token: token,
            refresh_token: "runtime-refresh-token",
            authentication_method: "Password",
          })
        }

        case `GET /sso/jwks/${FIXTURE.workosClient}`:
          return RuntimeResponse.json(jwks)
        default:
          return null
      }
    },
  })
  const sockets: RuntimeSocket[] = []

  try {
    const welcome = await worker.fetch(`${FIXTURE.origin}/welcome`, { redirect: "manual" })

    assert.equal(welcome.status, 200)
    assert.equal(welcome.headers.get("Referrer-Policy"), "same-origin")
    assert.match(await welcome.text(), /name="email"/)
    const submitted = await worker.fetch(`${FIXTURE.origin}/welcome`, {
      method: "POST",
      headers: { Origin: FIXTURE.origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: EMAIL }).toString(),
      redirect: "manual",
    })

    assert.equal(submitted.status, 303, await submitted.text())
    assert.equal(submitted.headers.get("Location"), "/welcome/sent")
    assert.equal(invitationSent, false, "Confirmation waits for the payment check only")
    workosReady.resolve()

    const invitationDeadline = Date.now() + 5000
    const invitationRecord = db
      .prepare("SELECT invitation_id FROM whop_buyers WHERE email = ?")
      .bind(EMAIL)
    let recorded = await invitationRecord.first<string>("invitation_id")

    while (!recorded && Date.now() < invitationDeadline) {
      await Bun.sleep(25)
      recorded = await invitationRecord.first<string>("invitation_id")
    }

    assert.equal(invitationSent, true)
    assert.equal(recorded, invite.id)

    const attempts = await db
      .prepare("SELECT subject FROM welcome_attempts")
      .all<{ subject: string }>()

    assert.equal(attempts.results.length, 1)
    assert.match(attempts.results[0]?.subject ?? "", /^address:[a-f0-9]{64}$/)

    const destination = "/plugins/verify?session_uri=fixture-app-pending"
    const retryPath = `/sign-in?${new URLSearchParams({ redirect: destination })}`

    for (const [code, status] of [
      [null, 400],
      [OUTAGE_CODE, 503],
    ] as const) {
      const signIn = await worker.fetch(FIXTURE.origin + retryPath, { redirect: "manual" })

      assert.equal(signIn.status, 302)
      const authorization = new URL(signIn.headers.get("Location") ?? "")
      const state = authorization.searchParams.get("state")
      const cookie = signIn.headers.get("Set-Cookie")?.split(";")[0]

      assert.ok(state)
      assert.ok(cookie)
      challenge = authorization.searchParams.get("code_challenge")
      const callback = new URL("/auth/workos/callback", FIXTURE.origin)

      callback.searchParams.set("state", state)

      if (code) callback.searchParams.set("code", code)

      const result = await worker.fetch(callback.href, {
        headers: { Cookie: cookie },
        redirect: "manual",
      })

      assert.equal(result.status, status)
      assert.equal(result.headers.get("Referrer-Policy"), "no-referrer")
      assert.equal(result.headers.get("Cache-Control"), "no-store")
      assert.ok((await result.text()).includes(`href="${retryPath}"`))
      const responseCookies = result.headers.getSetCookie()

      assert.ok(responseCookies.some((value) => value.includes("Max-Age=0")))
      assert.ok(responseCookies.every((value) => !value.startsWith("vex_session=")))
    }

    console.log("PASS cancelled and unavailable web sign-in keep the intended return path")

    const signInWith = async (code: string, invitation: string) => {
      const signIn = await worker.fetch(
        `${FIXTURE.origin}/sign-in?invitation_token=${invitation}`,
        {
          redirect: "manual",
        },
      )
      const authorization = new URL(signIn.headers.get("Location") ?? "")
      const state = authorization.searchParams.get("state")
      const signInCookie = signIn.headers.get("Set-Cookie") ?? ""
      const stateCookie = signInCookie.split(";")[0]

      assert.equal(signIn.status, 302)
      assert.equal(authorization.searchParams.get("invitation_token"), invitation)
      assert.equal(authorization.searchParams.get("code_challenge_method"), "S256")
      assert.match(signInCookie, /HttpOnly/i)
      assert.ok(state)
      assert.ok(stateCookie)
      challenge = authorization.searchParams.get("code_challenge")
      assert.ok(challenge)
      const callback = new URL(authorization.searchParams.get("redirect_uri") ?? "")

      assert.equal(callback.href, `${FIXTURE.origin}/auth/workos/callback`)
      callback.search = new URLSearchParams({ state, code }).toString()
      const signedIn = await worker.fetch(callback.href, {
        headers: { Cookie: stateCookie },
        redirect: "manual",
      })

      assert.equal(signedIn.status, 303, await signedIn.text())
      assert.equal(signedIn.headers.get("Location"), "/")
      const cookie = signedIn.headers
        .getSetCookie()
        .find((value) => value.startsWith("vex_session="))
      const credential = cookie?.split(";")[0]

      assert.ok(credential)
      assert.match(cookie ?? "", /HttpOnly/i)
      assert.match(cookie ?? "", /Secure/i)

      return credential
    }

    await db
      .prepare("UPDATE whop_buyers SET invitation_id = NULL WHERE email = ?")
      .bind(EMAIL)
      .run()
    const credential = await signInWith(CODE, INVITE)
    const headers = { Cookie: credential, Origin: FIXTURE.origin }
    const session = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { headers })

    assert.equal(session.status, 200)
    assert.deepEqual(
      z.object({ id: z.string(), email: z.string(), role: z.string() }).parse(await session.json()),
      {
        id: USER,
        email: EMAIL,
        role: "member",
      },
    )

    const connect = async (path: string) => {
      const response = await worker.fetch(`${FIXTURE.origin}/agents/${path}`, {
        headers: { ...headers, Upgrade: "websocket" },
        redirect: "manual",
      })

      assert.equal(response.status, 101)
      const socket = response.webSocket

      assert.ok(socket)
      sockets.push(socket)
      socket.accept()

      return socket
    }
    const hub = await connect(`user-hub/${USER}`)
    const roster = await callSocket(hub, "buyer-bots", "listBots")
    const bots = z.array(z.object({ id: z.int(), kind: z.string() })).parse(roster.result)
    const vector = bots.find((bot) => bot.kind === "vector")

    assert.ok(vector)
    const chat = await connect(`bot-agent/${USER}:${vector.id}`)
    const thread = await callSocket(chat, "buyer-first-chat", "createThread")
    const { id: threadId } = z.object({ id: z.int().positive() }).parse(thread.result)
    const sent = await callSocket(chat, "buyer-first-send", "send", [
      { threadId, clientId: "buyer-first-message", text: "Can you help me organize my notes?" },
    ])
    const { turnId } = z.object({ turnId: z.int().positive() }).parse(sent.result)
    const deadline = Date.now() + 5000
    let reply = ""

    while (Date.now() < deadline) {
      const replay = await callSocket(chat, "buyer-replay", "subscribe", [{ threadId, fromSeq: 0 }])
      const events = ThreadReplay.parse(replay.result).events.flatMap((record) =>
        record.turnId === turnId ? [record.event] : [],
      )
      const failure = events.find((event) => event.type === "error")

      assert.equal(failure, undefined, JSON.stringify(failure))

      if (events.some((event) => event.type === "done")) {
        reply = events.map((event) => (event.type === "text" ? event.delta : "")).join("")
        break
      }

      await Bun.sleep(25)
    }

    assert.equal(reply, REPLY)
    console.log("PASS paid buyer completes WorkOS sign-in and receives a first Vector reply")

    const checkAccess = async (expected: number) => {
      await db.prepare("UPDATE whop_buyers SET checked_at = 0 WHERE user_id = ?").bind(USER).run()
      const response = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { headers })

      assert.equal(response.status, expected, await response.text())
    }

    billingUnavailable = true
    // A stored term that has not ended keeps the buyer signed in while Whop cannot answer.
    await checkAccess(200)
    const pairing = async (id: string) => {
      const result = await callSocket(hub, id, "createRunnerPairing")

      return z.object({ pairToken: z.string() }).parse(result.result).pairToken
    }
    const pair = (pairToken: string) =>
      worker.fetch(`${FIXTURE.origin}/runner/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pairToken, name: "Local runner" }),
      })
    const livePair = await pairing("outage-live-pair")
    const expiredPair = await pairing("outage-expired-pair")
    const renewedPair = await pairing("outage-renewed-pair")

    assert.equal((await pair(livePair)).status, 200)
    await db
      .prepare("UPDATE whop_buyers SET paid_until = ?, checked_at = 0 WHERE user_id = ?")
      .bind(Date.now() - 1000, USER)
      .run()
    assert.equal((await pair(expiredPair)).status, 401)
    // A lapsed stored term cannot be confirmed during the outage, so the session is unavailable.
    await checkAccess(503)
    onBillingOutage = async () => {
      await db
        .prepare("UPDATE whop_buyers SET paid_until = ?, checked_at = 0 WHERE user_id = ?")
        .bind(paidEnd, USER)
        .run()
    }

    assert.equal((await pair(renewedPair)).status, 200)
    onBillingOutage = undefined
    billingUnavailable = false
    await checkAccess(200)
    console.log("PASS a Whop outage respects the latest paid boundary for runner pairing")

    cancelled = true
    await checkAccess(200)
    const hubClosed = Promise.withResolvers<number>()
    const chatClosed = Promise.withResolvers<{ code: number; reason: string }>()

    hub.addEventListener("close", (event) => hubClosed.resolve(event.code), { once: true })
    chat.addEventListener(
      "close",
      (event) => chatClosed.resolve({ code: event.code, reason: event.reason }),
      { once: true },
    )
    refundedAmount = "5.00"
    await db.prepare("UPDATE whop_buyers SET checked_at = 0 WHERE user_id = ?").bind(USER).run()
    const refusalDeadline = Date.now() + ACCESS_CACHE_MS + CLOSE_BUDGET_MS
    let request = 0

    // The bot agent reuses an allowed verdict for ACCESS_CACHE_MS, so the refund lands on a later message.
    while (Date.now() < refusalDeadline) {
      const answered = await callSocket(chat, `buyer-refunded-${request++}`, "listQueue", [
        { threadId },
      ]).then(
        () => true,
        () => false,
      )

      if (!answered) break

      await Bun.sleep(100)
    }

    const closes = await Promise.race([
      Promise.all([chatClosed.promise, hubClosed.promise]),
      Bun.sleep(CLOSE_BUDGET_MS).then(() => null),
    ])

    assert.ok(closes, "A refund must close both the chat and account sockets")
    const [chatClose, hubClose] = closes

    assert.deepEqual(chatClose, { code: 1008, reason: "Account disabled" })
    assert.equal(hubClose, 1008, "Refund detected on one socket must close the others")
    await checkAccess(401)
    refundedAmount = "0.00"
    periodEnd = Date.now() - 1000
    await db
      .prepare("UPDATE whop_buyers SET paid_until = ?, checked_at = ? WHERE user_id = ?")
      .bind(periodEnd, Date.now(), USER)
      .run()
    const expired = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, { headers })

    assert.equal(expired.status, 401, await expired.text())

    const refused = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${USER}`, {
      headers: { ...headers, Upgrade: "websocket" },
    })

    assert.equal(refused.status, 401)

    const before = billingLookups

    // An unfinished purchase reservation for this email must not affect a real manual invite.
    await db
      .prepare(
        "INSERT INTO whop_buyers (email, member_id, paid_until, checked_at) VALUES (?, ?, 0, 0)",
      )
      .bind(MANUAL_EMAIL, MEMBER)
      .run()
    const manual = await signInWith(MANUAL_CODE, "runtime-manual-invitation")
    const manualResponse = await worker.fetch(`${FIXTURE.origin}/api/v1/session`, {
      headers: { Cookie: manual },
    })

    assert.equal(manualResponse.status, 200, await manualResponse.text())
    assert.equal(billingLookups, before, "A manual account must never query Whop")

    const deletedUser = "user_deleted_before_link"
    const payload = JSON.stringify({
      id: "event_fixture_deletion",
      event: "user.deleted",
      created_at: new Date().toISOString(),
      data: { object: "user", id: deletedUser, email: "deleted@example.test" },
    })
    const timestamp = Date.now()
    const signature = createHmac("sha256", FIXTURE.workosWebhookSecret)
      .update(`${timestamp}.${payload}`)
      .digest("hex")
    const deletion = await worker.fetch(`${FIXTURE.origin}/auth/workos/events`, {
      method: "POST",
      headers: { "WorkOS-Signature": `t=${timestamp},v1=${signature}` },
      body: payload,
    })

    assert.equal(deletion.status, 204, await deletion.text())
    assert.deepEqual(
      await db
        .prepare("SELECT kind FROM workos_revocations WHERE workos_id = ?")
        .bind(deletedUser)
        .first(),
      { kind: "user" },
    )
    console.log("PASS a signed WorkOS deletion records the identity before account linkage")
    console.log(
      "PASS cancellation honors the paid boundary, partial refund closes sockets, manual access stays live",
    )
  } finally {
    workosReady.resolve()

    try {
      for (const socket of sockets) socket.close(1000, "Buyer smoke finished")
    } finally {
      await mf.dispose()
    }
  }

  assert.deepEqual(outbound, [], "Unexpected outbound calls in the buyer flow")
  assert.deepEqual(backgroundErrors, [], "Background errors in the buyer flow")
}
