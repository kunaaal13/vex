import assert from "node:assert/strict"

import { RUNNER_PROTOCOL } from "@vex/core/protocol/runner"
import type { MessageEvent as RuntimeMessageEvent } from "miniflare"
import { z } from "zod"

import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

export async function checkRunnerPairing(directory: string) {
  const { mf, db, outbound } = await startWorker(directory)

  try {
    const userId = "runner_pairing_owner"

    await seedOwnerSession(db, { userId, email: FIXTURE.email, token: FIXTURE.token })

    const base = await mf.ready
    const request = (path: string, init?: Parameters<typeof mf.dispatchFetch>[1]) =>
      mf.dispatchFetch(new URL(path, base), init)
    const json = (path: string, body: object) =>
      request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    const start = await json("/runner/device/start", { name: "Desk <One>" })

    assert.equal(start.status, 200, await start.clone().text())
    assert.equal(start.headers.get("Cache-Control"), "no-store")
    const { deviceCode, userCode, verificationUri, verificationUriComplete } = z
      .object({
        deviceCode: z.string().length(43),
        userCode: z.string().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/),
        verificationUri: z.string(),
        verificationUriComplete: z.string(),
      })
      .parse(await start.json())
    const form = new URL(verificationUri)
    const review = new URL(verificationUriComplete)

    assert.equal(form.href, `${FIXTURE.origin}/pair`)
    assert.equal(review.href, `${form.href}?code=${userCode}`)

    const poll = () => json("/runner/device/poll", { deviceCode })
    const approve = (origin: string, headers: Record<string, string> = {}) =>
      request("/pair", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: origin,
        },
        body: new URLSearchParams({ code: userCode }).toString(),
      })
    const cookie = { Cookie: `vex_session=${FIXTURE.token}` }
    const pending = await poll()

    assert.equal(pending.status, 202)
    assert.equal(pending.headers.get("Retry-After"), "5")
    assert.equal(await pending.text(), "")
    assert.match(await (await request("/pair")).text(), /Enter the code shown in your terminal/)

    const unsigned = await request(review.pathname + review.search)

    assert.equal(unsigned.status, 401)
    assert.match(await unsigned.text(), /href="\/sign-in\?redirect=%2Fpair%3Fcode%3D/)
    assert.equal((await approve(FIXTURE.origin)).status, 401)
    assert.equal((await approve("https://other.example", cookie)).status, 403)

    const preview = await request(review.pathname + review.search, { headers: cookie })

    assert.equal(preview.status, 200)
    assert.match(await preview.text(), /Desk &#60;One&#62;/)
    assert.equal((await poll()).status, 202)

    const manual = await request(`/pair?code=${userCode.toLowerCase().replace("-", "")}`, {
      headers: cookie,
    })

    assert.equal(manual.status, 200)
    assert.match(await manual.text(), /Pair runner/)
    const approvals = await Promise.all([
      approve(FIXTURE.origin, cookie),
      approve(FIXTURE.origin, cookie),
    ])

    assert.deepEqual(
      approvals.map((response) => response.status).toSorted((a, b) => a - b),
      [200, 400],
    )
    assert.equal((await json("/runner/device/poll", { deviceCode: userCode })).status, 400)
    assert.equal((await json("/runner/device/poll", { deviceCode: "a".repeat(43) })).status, 410)

    const grant = await poll()

    assert.equal(grant.status, 200)
    const { pairToken } = z.object({ pairToken: z.string() }).parse(await grant.json())
    const registered = await json("/runner/pair", { pairToken, name: "Desk <One>" })

    assert.equal(registered.status, 200, await registered.clone().text())
    const runner = z
      .object({ userId: z.string(), runnerId: z.string(), secret: z.string() })
      .parse(await registered.json())

    assert.equal(runner.userId, userId)
    assert.equal((await json("/runner/pair", { pairToken, name: "Another" })).status, 401)

    const runnerHeaders = {
      Upgrade: "websocket",
      Authorization: `Bearer ${runner.userId}.${runner.runnerId}.${runner.secret}`,
    }
    const device = await request("/runner/connect", { headers: runnerHeaders })
    const account = await request(`/agents/user-hub/${userId}`, {
      headers: { ...cookie, Upgrade: "websocket", Origin: FIXTURE.origin },
    })

    assert.equal(device.status, 101)
    assert.equal(account.status, 101)
    assert.ok(device.webSocket)
    assert.ok(account.webSocket)
    device.webSocket.accept()
    account.webSocket.accept()
    const runnerSocket = device.webSocket
    const ownerSocket = account.webSocket
    const hello = async (capabilities: string[]) => {
      const welcome = nextMessage(runnerSocket, "welcome")

      runnerSocket.send(
        JSON.stringify({
          type: "hello",
          name: "Standalone Linux runner",
          engines: ["codex"],
          protocol: RUNNER_PROTOCOL,
          version: "0.3.1",
          capabilities,
        }),
      )
      await welcome
    }
    const uninstall = (id: string) =>
      callSocket(ownerSocket, id, "uninstallRunner", [{ runnerId: runner.runnerId }])
    const listedRunners = async () => {
      const response = await request("/api/v1/runners", { headers: cookie })

      assert.equal(response.status, 200, await response.clone().text())

      return z.array(z.object({ id: z.string(), online: z.boolean() })).parse(await response.json())
    }
    const listedOnline = async () =>
      (await listedRunners()).find((item) => item.id === runner.runnerId)?.online

    await hello([])
    const unsupported = await uninstall("missing-capability")

    assert.equal(unsupported.success, false)
    await hello(["uninstall-service"])
    const busyRequest = nextMessage(device.webSocket, "service.uninstall")
    const busyResult = uninstall("busy-runner")
    const { requestId: busyId } = await busyRequest

    assert.ok(busyId)

    device.webSocket.send(
      JSON.stringify({
        type: "service.uninstalled",
        requestId: busyId,
        error: "A turn is still running on this computer.",
      }),
    )

    const busy = await busyResult

    assert.equal(busy.success, false)
    assert.match(busy.error ?? "", /turn is still running/)

    const pairing = await callSocket(ownerSocket, "pair-another", "createRunnerPairing")
    const anotherToken = z.object({ pairToken: z.string() }).parse(pairing.result).pairToken
    const anotherResponse = await json("/runner/pair", { pairToken: anotherToken, name: "Other" })
    const another = z.object({ runnerId: z.string() }).parse(await anotherResponse.json())
    const bots = await callSocket(ownerSocket, "list-bots", "listBots")
    const [bot] = z.array(z.object({ id: z.int() })).parse(bots.result)

    assert.ok(bot)
    const otherBinding = await callSocket(ownerSocket, "other-binding", "updateBot", [
      { botId: bot.id, runnerId: another.runnerId },
    ])

    assert.equal(otherBinding.success, true, otherBinding.error ?? "Other runner was blocked")
    const otherRemoval = await callSocket(ownerSocket, "other-removal", "deleteRunner", [
      { runnerId: another.runnerId },
    ])

    assert.equal(otherRemoval.success, true, otherRemoval.error ?? "Other removal was blocked")
    const blockedBinding = await callSocket(ownerSocket, "affected-binding", "updateBot", [
      { botId: bot.id, runnerId: runner.runnerId },
    ])

    assert.equal(blockedBinding.success, true, blockedBinding.error ?? "Runner stayed fenced")
    const managed = await callSocket(
      ownerSocket,
      "managed-after-refusal",
      "provisionManagedComputer",
    )

    assert.equal(managed.success, false)
    assert.doesNotMatch(managed.error ?? "", /Retry the computer uninstall/)
    assert.equal(await listedOnline(), true, "A connected runner should read online in Settings")

    const successRequest = nextMessage(device.webSocket, "service.uninstall")
    const successResult = uninstall("idle-runner")
    const { requestId } = await successRequest

    assert.ok(requestId)
    assert.equal(
      await listedOnline(),
      false,
      "A runner being uninstalled must not read online and offer another uninstall",
    )

    const concurrentBot = await callSocket(ownerSocket, "create-during-uninstall", "createBot", [
      {
        name: "Fixture bot",
        role: "Test runner placement",
        computer: { kind: "paired", runnerId: runner.runnerId, engineId: "codex" },
      },
    ])

    assert.equal(concurrentBot.success, false)
    assert.match(concurrentBot.error ?? "", /already being updated/)

    device.webSocket.send(JSON.stringify({ type: "service.uninstalled", requestId }))

    const removed = await successResult

    assert.equal(removed.success, true, removed.error ?? "The runner did not uninstall")
    const revoked = await request("/runner/connect", { headers: runnerHeaders })

    assert.equal(revoked.status, 401)
    account.webSocket.close(1000)
    console.log(
      "PASS browser uninstall waits for a capable runner to confirm cleanup before revocation",
    )

    await db.prepare("UPDATE runner_device_pairs SET expires_at = 0").run()

    assert.equal((await poll()).status, 410)
    assert.deepEqual(outbound, [])
    console.log(
      "PASS runner pairing through the Worker, browser approval and one-time registration",
    )
  } finally {
    await mf.dispose()
  }
}

const WireMessage = z.object({
  type: z.string(),
  requestId: z.string().optional(),
})

function nextMessage(socket: RuntimeSocket, type: string): Promise<z.infer<typeof WireMessage>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", receive)
      reject(new Error(`Missing runner ${type} message`))
    }, 5_000)
    const receive = (event: RuntimeMessageEvent) => {
      if (typeof event.data !== "string") return

      const value = WireMessage.safeParse(JSON.parse(event.data))

      if (!value.success || value.data.type !== type) return

      clearTimeout(timer)
      socket.removeEventListener("message", receive)
      resolve(value.data)
    }

    socket.addEventListener("message", receive)
  })
}
