import { AttachmentId } from "@vex/core/attachments/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { getAttachment } from "@vex/server/attachments/store"
import { accountExists } from "@vex/server/auth/accounts"
import { type PairToken, verifyPairToken } from "@vex/server/auth/pair-token"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { z } from "zod"

import { runnerDeviceRequest } from "../auth/runner-device"
import { readBody } from "./read-body"
import { parseRunnerBearer } from "./runner-bearer"
import { runnerCi } from "./runner-ci"

/** `POST /runner/pair`'s body. */
const PairRunnerRequest = z.object({
  pairToken: z.string().min(8).max(320),
  name: z.string().trim().min(1).max(80),
})

/**
 * `<userId>.<code>` as minted before pairing tokens carried a signature. It still spends a real
 * code, so it is accepted while its account exists; the existence read is what keeps an unknown id
 * from waking a Durable Object.
 */
async function legacyPairToken(env: Env, token: string): Promise<PairToken | null> {
  const [userId = "", code = "", extra] = token.split(".")

  if (!userId || !code || !isUndefined(extra)) return null

  const exists = await accountExists(env.DB, userId)

  return exists ? { userId, code } : null
}

/**
 * `GET /runner/attachments/<id>`: a file the user attached, for their runner to put in the bot's
 * folder. The runner's own bearer token picks the user, so it reaches only that user's files.
 */
async function runnerAttachment(request: Request, env: Env, id: string): Promise<Response> {
  const credential = parseRunnerBearer(request.headers.get("Authorization"))

  if (credential?.kind !== "runner") return new Response("Unauthorized", { status: 401 })

  const { userId, runnerId, secret } = credential
  const exists = await accountExists(env.DB, userId)

  const valid = exists
    ? await env.RUNNER_HUB.getByName(userId).verifyRunner(runnerId, secret)
    : false

  if (!valid) return new Response("Unauthorized", { status: 401 })

  if (await isDisabled(env, userId)) return new Response("Unauthorized", { status: 401 })

  const attachmentId = AttachmentId.safeParse(id)

  const stored = attachmentId.success
    ? await getAttachment(env.BLOBS, userId, attachmentId.data)
    : null

  if (!stored) return new Response("Not found", { status: 404 })

  return new Response(stored.body.body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(stored.ref.size),
    },
  })
}

/**
 * `/runner/...`: the headless installer, runner pairing and authenticated runner traffic.
 * `POST /runner/pair` checks a pairing token from Settings (`<userId>.<code>.<signature>`) before
 * it reaches any Durable Object, then returns the runner's credentials; `/runner/connect` is its
 * WebSocket, authorised by `Bearer <userId>.<runnerId>.<secret>`; `/runner/attachments/<id>` serves
 * files.
 */
export async function runner(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname.startsWith("/runner/ci/")) return runnerCi(request, env, url)

  if (url.pathname === "/runner/device/start" || url.pathname === "/runner/device/poll") {
    return runnerDeviceRequest(request, env, url.pathname.endsWith("/start"))
  }

  const installer = url.pathname === "/runner/install.sh" || url.pathname === "/runner/install.ps1"

  const release =
    url.pathname === "/runner/release.sha256" ||
    url.pathname === "/runner/release.json" ||
    url.pathname === "/runner/release.sig"

  if (installer || release || url.pathname === "/runner/vex-runner.tar.gz") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } })
    }

    const asset = await env.ASSETS?.fetch(request)

    if (!asset?.ok || asset.headers.get("Content-Type")?.startsWith("text/html")) {
      return new Response("Runner download not found", { status: 404 })
    }

    const response = new Response(asset.body, asset)
    let contentType = "application/gzip"

    if (installer || release) contentType = "text/plain; charset=utf-8"

    if (url.pathname === "/runner/release.json") contentType = "application/json; charset=utf-8"

    response.headers.set("Content-Type", contentType)
    response.headers.set("X-Content-Type-Options", "nosniff")
    response.headers.set("Cache-Control", "no-store")

    return response
  }

  const attachment = /^\/runner\/attachments\/([^/]+)$/.exec(url.pathname)?.[1]

  if (attachment && request.method === "GET") return runnerAttachment(request, env, attachment)

  if (url.pathname === "/runner/pair" && request.method === "POST") {
    const payload = await readBody(request.body, 2_048)
    const body = PairRunnerRequest.safeParse(
      payload ? await new Response(payload).json().catch(() => null) : null,
    )

    if (!body.success)
      return Response.json({ error: "Send a pairing code and a name" }, { status: 400 })

    const token = body.data.pairToken
    const signed = await verifyPairToken(env.GATEWAY_SECRET, token)
    const unsigned = signed ? null : await legacyPairToken(env, token)
    const pairing = signed ?? unsigned

    if (!pairing)
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })

    if (await isDisabled(env, pairing.userId)) {
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })
    }

    const paired = await env.RUNNER_HUB.getByName(pairing.userId).pair(pairing.code, body.data.name)

    if (!paired)
      return Response.json({ error: "That pairing code is wrong or expired" }, { status: 401 })

    return Response.json(
      { userId: pairing.userId, runnerId: paired.runnerId, secret: paired.secret },
      { headers: { "Cache-Control": "no-store" } },
    )
  }

  if (url.pathname === "/runner/connect") {
    const credential = parseRunnerBearer(request.headers.get("Authorization"))

    if (credential?.kind !== "runner") return new Response("Unauthorized", { status: 401 })

    const { userId, runnerId, secret } = credential

    const exists = await accountExists(env.DB, userId)

    if (!exists) return new Response("Unauthorized", { status: 401 })

    const forwarded = new Request(request)

    forwarded.headers.set("x-runner-id", runnerId)
    forwarded.headers.set("x-runner-secret", secret)
    forwarded.headers.set("x-runner-user", userId)

    return env.RUNNER_HUB.getByName(userId).fetch(forwarded)
  }

  return new Response("Not found", { status: 404 })
}
