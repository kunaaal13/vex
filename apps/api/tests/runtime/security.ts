import assert from "node:assert/strict"

import { Response } from "miniflare"
import { z } from "zod"

import { FIXTURE, seedOwnerSession, startWorker, tokenHash } from "./worker-harness"

const SetupProfile = z.object({
  onboarding: z.string(),
  onboardingStep: z.enum(["name", "computer"]).optional(),
  name: z.string(),
})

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

    const landing = new URL("/auth/landing-session", await mf.ready)
    const site = "https://tryvex.cc"
    const cookie = `vex_session=${FIXTURE.token}`
    const unsigned = await mf.dispatchFetch(landing, { headers: { Origin: site } })

    assert.equal(unsigned.status, 401)

    const signed = await mf.dispatchFetch(landing, { headers: { Origin: site, Cookie: cookie } })

    assert.equal(signed.status, 204)
    assert.equal(await signed.text(), "")
    assert.equal(signed.headers.get("Access-Control-Allow-Origin"), site)
    assert.equal(signed.headers.get("Access-Control-Allow-Credentials"), "true")
    assert.equal(signed.headers.get("Cache-Control"), "private, no-store")
    assert.equal(signed.headers.get("Vary"), "Origin")

    const wrongSite = await mf.dispatchFetch(landing, {
      headers: { Origin: "https://example.test", Cookie: cookie },
    })

    assert.equal(wrongSite.status, 403)
    assert.equal(wrongSite.headers.get("Access-Control-Allow-Origin"), null)

    const bearer = await mf.dispatchFetch(landing, {
      headers: { Origin: site, Authorization: `Bearer ${FIXTURE.token}` },
    })

    assert.equal(bearer.status, 401)

    const setup = `${FIXTURE.origin}/api/v1/account/onboarding`
    const profile = `${FIXTURE.origin}/api/v1/session`
    const submit = (
      status: string,
      name?: string,
      session: string = FIXTURE.token,
      step?: "name" | "computer",
    ) =>
      worker.fetch(setup, {
        method: "PATCH",
        headers: {
          ...headers,
          Authorization: `Bearer ${session}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status, name, step }),
      })

    assert.equal((await submit("later", "owner@example.test")).status, 400)
    assert.equal((await submit("later", "Avery")).status, 200)

    const deferred = await worker.fetch(profile, { headers })

    assert.equal(SetupProfile.parse(await deferred.json()).onboarding, "later")
    assert.equal((await submit("later", "Avery", FIXTURE.token, "name")).status, 200)

    const welcomeDeferred = await worker.fetch(profile, { headers })
    const welcome = SetupProfile.parse(await welcomeDeferred.json())

    assert.equal(welcome.onboarding, "later")
    assert.equal(welcome.onboardingStep, "name")
    assert.equal((await submit("complete")).status, 200)
    assert.equal((await submit("skipped", "Old tab")).status, 200)

    const completed = await worker.fetch(profile, { headers })
    const person = SetupProfile.parse(await completed.json())

    assert.equal(person.onboarding, "complete")
    assert.equal(person.onboardingStep, undefined)
    assert.equal(person.name, "Avery")

    const otherSession = await seedOwnerSession(db, {
      userId: "vex_fixture_skip_setup",
      email: "skip-setup@example.test",
      token: crypto.randomUUID().replaceAll("-", ""),
    })

    const otherHeaders = { ...headers, Authorization: `Bearer ${otherSession}` }

    assert.equal((await submit("later", undefined, otherSession, "computer")).status, 200)

    const computerDeferred = await worker.fetch(profile, { headers: otherHeaders })
    const computer = SetupProfile.parse(await computerDeferred.json())

    assert.equal(computer.onboarding, "later")
    assert.equal(computer.onboardingStep, "computer")
    assert.equal((await submit("skipped", undefined, otherSession)).status, 200)
    assert.equal((await submit("later", "Old tab", otherSession)).status, 200)

    const skipped = await worker.fetch(profile, {
      headers: { ...headers, Authorization: `Bearer ${otherSession}` },
    })

    assert.equal(SetupProfile.parse(await skipped.json()).onboarding, "skipped")
    console.log("PASS onboarding persists and stale tabs cannot reopen completed or skipped setup")

    const hint = await tokenHash(FIXTURE.token)
    const hintAsCredential = await worker.fetch(profile, {
      headers: { Authorization: `Bearer ${hint}`, Origin: FIXTURE.origin },
    })

    assert.equal(hintAsCredential.status, 401)

    const { LANDING_FIXTURE } = await mf.getBindings<{
      LANDING_FIXTURE: { isActive(value: string): Promise<boolean> }
    }>(FIXTURE.worker)

    assert.equal(await LANDING_FIXTURE.isActive(hint), true)
    assert.equal(await LANDING_FIXTURE.isActive(FIXTURE.token), false)

    await db.prepare("UPDATE workos_sessions SET expires_at = 0").run()

    const expired = await mf.dispatchFetch(landing, { headers: { Origin: site, Cookie: cookie } })

    assert.equal(expired.status, 401)
    assert.equal(await LANDING_FIXTURE.isActive(hint), false)
    console.log("PASS homepage session probe allows a live browser session from the landing site")
  } finally {
    await mf.dispose()
  }
}
