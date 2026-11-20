import assert from "node:assert/strict"

import { Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker, tokenHash } from "./worker-harness"

const USER_ID = "user_smoke_push"
const SUBSCRIPTION_ENDPOINT = "https://fcm.googleapis.com/wp/worker-runtime-fixture"
const ProbeResult = z.object({ sent: z.int(), total: z.int() })

async function pushKeys() {
  const { publicKey, privateKey } = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )
  const raw = await crypto.subtle.exportKey("raw", publicKey)
  const jwk = await crypto.subtle.exportKey("jwk", privateKey)

  assert.ok(jwk.d)

  return { publicKey: Buffer.from(raw).toString("base64url"), privateKey: jwk.d }
}

async function expectStatus(response: RuntimeResponse, status: number) {
  assert.equal(
    response.status,
    status,
    status === response.status ? "Expected status matched" : await response.text(),
  )
  await response.body?.cancel()
}

/** Exercises the real HTTP route, socket RPC, Durable Object outbox and encrypted push request. */
export async function checkWebPush(directory: string) {
  const vapid = await pushKeys()
  const browser = await pushKeys()
  const subscriberToken = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
    "base64url",
  )
  const tokenDigest = await tokenHash(subscriberToken)

  let accepted = 0
  let providerStatus = 201

  const { mf, worker, db, outbound, backgroundErrors } = await startWorker(
    directory,
    undefined,
    async (request) => {
      if (new URL(request.url).hostname === "api.workos.com") {
        return new RuntimeResponse(null, { status: 204 })
      }

      if (request.url !== SUBSCRIPTION_ENDPOINT) return null

      assert.equal(request.method, "POST")
      assert.match(request.headers.get("authorization") ?? "", /^vapid t=/)
      assert.equal(request.headers.get("content-encoding"), "aes128gcm")
      assert.ok(Number(request.headers.get("ttl")) > 0)
      assert.ok((await request.arrayBuffer()).byteLength > 86)
      accepted += 1

      return new RuntimeResponse(null, {
        status: providerStatus,
        headers: providerStatus === 307 ? { Location: "https://other.example.test/" } : {},
      })
    },
    vapid,
  )
  let socket: RuntimeSocket | undefined

  try {
    const token = await seedOwnerSession(db, {
      userId: USER_ID,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const headers = { Cookie: `vex_session=${subscriberToken}`, Origin: FIXTURE.origin }
    const endpoint = `${FIXTURE.origin}/api/web-push`
    const request = (method: string, data: Record<string, unknown>) =>
      worker.fetch(endpoint, {
        method,
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
    const subscribe = {
      endpoint: SUBSCRIPTION_ENDPOINT,
      keys: {
        p256dh: browser.publicKey,
        auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
      },
    }
    const connectHub = async () => {
      const response = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${USER_ID}`, {
        headers: { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin, Upgrade: "websocket" },
        redirect: "manual",
      })

      assert.ok(
        response.webSocket,
        response.status === 101 ? "Expected a socket" : await response.text(),
      )
      response.webSocket.accept()

      return response.webSocket
    }
    const testPush = async (hub: RuntimeSocket, sent: number, total: number) => {
      const result = await callSocket(hub, crypto.randomUUID(), "testPush")

      assert.ok(result.success, result.error ?? "testPush failed")
      assert.deepEqual(ProbeResult.parse(result.result), { sent, total })
    }

    await db
      .prepare(
        "INSERT INTO workos_sessions (token_hash, user_id, workos_session_id, sealed_session, access_expires_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .bind(
        tokenDigest,
        USER_ID,
        "session_smoke_push",
        "sealed_smoke",
        Date.now() + 60_000,
        Date.now() + 3_600_000,
      )
      .run()
    await expectStatus(await worker.fetch(endpoint), 401)

    const config = await worker.fetch(endpoint, { headers })

    assert.equal(config.status, 200)
    assert.deepEqual(await config.json(), { publicKey: vapid.publicKey })
    await expectStatus(
      await request("POST", {
        ...subscribe,
        endpoint: "https://fcm.googleapis.com.example.test/wp/x",
      }),
      400,
    )
    await expectStatus(
      await request("POST", { ...subscribe, endpoint: "https://fcm.googleapis.com:444/wp/x" }),
      400,
    )
    await expectStatus(await request("POST", subscribe), 204)
    await expectStatus(await request("POST", subscribe), 204)
    socket = await connectHub()
    await testPush(socket, 2, 2)
    assert.equal(accepted, 1, "Registering the same browser twice must retain a single destination")

    await expectStatus(await request("DELETE", { endpoint: SUBSCRIPTION_ENDPOINT }), 204)
    await testPush(socket, 1, 1)
    assert.equal(accepted, 1)

    await expectStatus(await request("POST", subscribe), 204)
    providerStatus = 410
    await testPush(socket, 1, 2)
    assert.equal(accepted, 2)
    await testPush(socket, 1, 1)
    assert.equal(accepted, 2, "A push-service 410 removes the browser")

    providerStatus = 201
    await expectStatus(await request("POST", subscribe), 204)
    await db
      .prepare("UPDATE workos_sessions SET access_expires_at = 1 WHERE token_hash = ?")
      .bind(tokenDigest)
      .run()
    await testPush(socket, 2, 2)
    assert.equal(accepted, 3, "Short access-token expiry must not stop background delivery")

    providerStatus = 307
    await testPush(socket, 1, 2)
    assert.equal(accepted, 4)
    assert.deepEqual(outbound, [], "Redirects from a push service must never be followed")

    const closed = Promise.withResolvers<void>()

    socket.addEventListener("close", () => closed.resolve(), { once: true })

    const signedOut = await worker.fetch(`${FIXTURE.origin}/api/auth/sign-out`, {
      method: "POST",
      headers,
    })

    assert.equal(signedOut.status, 200)
    assert.deepEqual(await signedOut.json(), { signedOut: true })
    assert.equal(await Promise.race([closed.promise.then(() => true), Bun.sleep(5_000)]), true)
    socket = await connectHub()

    await testPush(socket, 1, 2)
    assert.equal(accepted, 4, "Signing out must prevent future push on its browser")
    await testPush(socket, 1, 1)
    assert.deepEqual(outbound, [])
    assert.deepEqual(backgroundErrors, [])
    console.log(
      "PASS browser push encryption, opt-out, expired endpoint pruning and WorkOS sign-out",
    )
  } finally {
    socket?.close()
    await mf.dispose()
  }
}
