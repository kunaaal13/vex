import assert from "node:assert/strict"

import { Response } from "miniflare"

import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

/** Exercises security-token issuance through the Worker with a local WorkOS stand-in. */
export async function checkSecurity(directory: string) {
  let calls = 0
  let mode: "ok" | "fail" | "redirect" = "ok"
  const { mf, worker, db } = await startWorker(directory, undefined, async (request) => {
    const url = new URL(request.url)

    if (url.origin !== "https://api.workos.com" || url.pathname !== "/widgets/token") return null

    calls++
    assert.equal(request.method, "POST")
    assert.deepEqual(await request.json(), { user_id: "workos_fixture_owner" })

    if (mode === "fail")
      return new Response("provider failure with private details", { status: 503 })

    if (mode === "redirect") return Response.redirect("https://foreign.example/collect", 302)

    return Response.json({ token: "widget_fixture_token" })
  })

  try {
    const path = `${FIXTURE.origin}/api/v1/account/security-token`
    const anonymous = await worker.fetch(path, {
      method: "POST",
      headers: { Origin: FIXTURE.origin },
    })

    assert.equal(anonymous.status, 401)
    assert.equal(calls, 0)

    await seedOwnerSession(db, {
      userId: "vex_fixture_owner",
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    await db
      .prepare("UPDATE user SET workos_user_id = ? WHERE id = ?")
      .bind("workos_fixture_owner", "vex_fixture_owner")
      .run()

    const headers = { Authorization: `Bearer ${FIXTURE.token}`, Origin: FIXTURE.origin }
    const foreign = await worker.fetch(path, {
      method: "POST",
      headers: {
        Origin: "https://foreign.example",
        Cookie: `vex_session=${FIXTURE.token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    })

    assert.equal(foreign.status, 403)
    assert.equal(calls, 0)

    const result = await worker.fetch(path, {
      method: "POST",
      headers,
      body: '{"user_id":"attacker"}',
    })

    assert.equal(result.status, 200)
    assert.equal(result.headers.get("Cache-Control"), "private, no-store")
    assert.deepEqual(await result.json(), { token: "widget_fixture_token" })
    assert.equal(calls, 1)

    mode = "fail"
    const unavailable = await worker.fetch(path, { method: "POST", headers })

    assert.equal(unavailable.status, 503)
    assert.doesNotMatch(await unavailable.text(), /private details/)

    mode = "redirect"
    const redirected = await worker.fetch(path, { method: "POST", headers })

    assert.equal(redirected.status, 503)
    assert.equal(calls, 3)
    console.log("PASS security widget token uses the signed-in account and fails safely")
  } finally {
    await mf.dispose()
  }
}
