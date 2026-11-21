import {
  approveRunnerDevice,
  normalizeRunnerCode,
  pendingRunnerDevice,
  pollRunnerDevice,
  runnerDeviceInterval,
  startRunnerDevice,
} from "@vex/server/auth/runner-device"
import { WORKOS_SESSION_COOKIE, identify } from "@vex/server/auth/workos"
import { Hono } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"

import { escape, page } from "../pages/page"
import { readBody } from "../transport/read-body"

const Start = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]+$/u),
})
const Poll = z.object({ deviceCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
const noStore = { "Cache-Control": "no-store" }

export async function runnerDeviceRequest(request: Request, env: Env, start: boolean) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...noStore, Allow: "POST" } })
  }

  if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json") {
    return Response.json({ error: "Send JSON" }, { status: 415, headers: noStore })
  }

  const payload = await readBody(request.body, 2048)
  const json: unknown = payload ? await new Response(payload).json().catch(() => null) : null

  if (start) {
    const body = Start.safeParse(json)

    if (!body.success) {
      return Response.json({ error: "Send a machine name" }, { status: 400, headers: noStore })
    }

    const device = await startRunnerDevice(
      env.DB,
      env.GATEWAY_SECRET,
      request.headers.get("CF-Connecting-IP") ?? "unknown",
      body.data.name,
    )

    if (!device) {
      return Response.json(
        { error: "Too many pairing attempts. Try again in a minute." },
        { status: 429, headers: { ...noStore, "Retry-After": "60" } },
      )
    }

    const verificationUri = new URL("/pair", env.VEX_ORIGIN)
    const verificationUriComplete = new URL(verificationUri)

    verificationUriComplete.searchParams.set("code", device.userCode)

    return Response.json(
      { ...device, verificationUri, verificationUriComplete, interval: runnerDeviceInterval },
      { headers: noStore },
    )
  }

  const body = Poll.safeParse(json)

  if (!body.success) {
    return Response.json({ error: "Send a device code" }, { status: 400, headers: noStore })
  }

  const result = await pollRunnerDevice(
    env.DB,
    env.GATEWAY_SECRET,
    env.MASTER_KEY,
    body.data.deviceCode,
  )

  if (result.state === "expired") {
    return Response.json({ error: "Pairing expired" }, { status: 410, headers: noStore })
  }

  if (result.state === "pending") {
    return new Response(null, {
      status: 202,
      headers: { ...noStore, "Retry-After": String(runnerDeviceInterval) },
    })
  }

  return Response.json({ pairToken: result.pairToken }, { headers: noStore })
}

function enterCode(message?: string) {
  return page(
    "Pair a runner",
    `<h1>Pair a runner</h1>
<p>${escape(message ?? "Enter the code shown in your terminal.")}</p>
<form action="/pair" method="get">
<label for="code">Pairing code</label>
<input id="code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" required>
<button class="button" type="submit">Continue</button>
</form>`,
    message ? 400 : 200,
  )
}

function expired() {
  return enterCode("This code is invalid, expired, or already used. Check the terminal for a code.")
}

function signIn(code: string | null) {
  const returnTo = code ? `/pair?code=${code}` : "/pair"

  return page(
    "Sign in to pair",
    `<h1>Sign in to pair</h1>
<p>Sign in to the Vex account you want to connect.</p>
<a class="button" href="/sign-in?redirect=${encodeURIComponent(returnTo)}">Sign in</a>`,
    401,
  )
}

export const runnerDevicePages = new Hono<{ Bindings: Env }>()
  .get("/pair", async (c) => {
    const input = c.req.query("code")

    if (!input) return enterCode()

    const code = normalizeRunnerCode(input.slice(0, 17))

    if (!code || input.length > 16) return expired()

    const identity =
      getCookie(c, WORKOS_SESSION_COOKIE) && !c.req.header("Authorization")
        ? await identify(c.req.raw, c.env)
        : null

    if (!identity) return signIn(code)

    const pending = await pendingRunnerDevice(c.env.DB, c.env.GATEWAY_SECRET, code)

    if (!pending) return expired()

    return page(
      "Pair this runner?",
      `<h1>Pair this runner?</h1>
<p>Connect <strong>${escape(pending.name)}</strong> to ${escape(identity.email)}.</p>
<p>Check that your terminal shows <strong>${escape(code)}</strong>.</p>
<form action="/pair" method="post">
<input type="hidden" name="code" value="${escape(code)}">
<button class="button" type="submit">Pair runner</button>
</form>`,
    )
  })
  .post("/pair", async (c) => {
    if (c.req.header("Origin") !== new URL(c.env.VEX_ORIGIN).origin) {
      return page("Pairing blocked", "<h1>Open the pairing link again.</h1>", 403)
    }

    if (c.req.header("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
      return enterCode("Enter the code shown in your terminal.")
    }

    const payload = await readBody(c.req.raw.body, 512)
    const code = payload
      ? normalizeRunnerCode(
          new URLSearchParams(new TextDecoder().decode(payload)).get("code") ?? "",
        )
      : null

    if (!code) return expired()

    const identity =
      getCookie(c, WORKOS_SESSION_COOKIE) && !c.req.header("Authorization")
        ? await identify(c.req.raw, c.env)
        : null

    if (!identity) return signIn(code)

    const pending = await pendingRunnerDevice(c.env.DB, c.env.GATEWAY_SECRET, code)

    if (!pending) return expired()

    const { pairToken } = await c.env.USER_HUB.getByName(identity.id).createRunnerPairing()
    const approved = await approveRunnerDevice(
      c.env.DB,
      c.env.MASTER_KEY,
      pending.deviceHash,
      identity.id,
      pairToken,
    )

    if (!approved) return expired()

    return page(
      "Runner approved",
      "<h1>Runner approved</h1><p>Return to your terminal to finish setup.</p>",
    )
  })
