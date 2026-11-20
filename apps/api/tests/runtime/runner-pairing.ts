import { Database } from "bun:sqlite"
import assert from "node:assert/strict"
import { join } from "node:path"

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
      callSocket(ownerSocket, id, "uninstallRunner", [{ runnerId: runner.runnerId }], 15_000)
    const listedRunners = async () => {
      const response = await request("/api/v1/runners", { headers: cookie })

      assert.equal(response.status, 200, await response.clone().text())

      return z.array(z.object({ id: z.string(), online: z.boolean() })).parse(await response.json())
    }
    const listedOnline = async () =>
      (await listedRunners()).find((item) => item.id === runner.runnerId)?.online

    await hello([])
    const createdOnRunner = await callSocket(ownerSocket, "create-on-paired-runner", "createBot", [
      {
        name: "Paired fixture bot",
        role: "Test work on a paired computer",
        computer: { kind: "paired", runnerId: runner.runnerId, engineId: "codex" },
      },
    ])

    assert.equal(createdOnRunner.success, true, createdOnRunner.error ?? "Could not create bot")
    const pairedBot = z
      .object({ runnerId: z.string(), engineId: z.literal("codex") })
      .parse(createdOnRunner.result)

    assert.equal(pairedBot.runnerId, runner.runnerId)
    console.log("PASS creates a Codex bot on the paired computer")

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
    const renamed = await callSocket(ownerSocket, "rename-another", "renameRunner", [
      { runnerId: another.runnerId, name: "  Work laptop  " },
    ])

    assert.equal(renamed.success, true, renamed.error ?? "Rename was refused")
    const namesResponse = await request("/api/v1/runners", { headers: cookie })
    const names = z
      .array(z.object({ id: z.string(), name: z.string() }))
      .parse(await namesResponse.json())

    assert.equal(names.find((item) => item.id === another.runnerId)?.name, "Work laptop")
    const blankName = await callSocket(ownerSocket, "rename-blank", "renameRunner", [
      { runnerId: another.runnerId, name: "   " },
    ])

    assert.equal(blankName.success, false)
    const goneRename = await callSocket(ownerSocket, "rename-gone", "renameRunner", [
      { runnerId: "no-such-runner", name: "Ghost" },
    ])

    assert.equal(goneRename.success, false)
    assert.match(goneRename.error ?? "", /no longer paired/)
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

    const firstRequest = nextMessage(device.webSocket, "service.uninstall")
    const firstTimeout = uninstall("first-late-refusal")
    const { requestId: firstId } = await firstRequest

    assert.ok(firstId)
    assert.equal((await firstTimeout).success, false)
    const secondRequest = nextMessage(device.webSocket, "service.uninstall")
    const secondTimeout = uninstall("second-late-refusal")
    const { requestId: secondId } = await secondRequest

    assert.ok(secondId)
    assert.equal((await secondTimeout).success, false)
    device.webSocket.send(
      JSON.stringify({ type: "service.uninstalled", requestId: firstId, error: "Not removed" }),
    )
    await Bun.sleep(1_500)
    const oldRefusal = await callSocket(ownerSocket, "old-refusal-binding", "updateBot", [
      { botId: bot.id, runnerId: runner.runnerId },
    ])

    assert.equal(oldRefusal.success, false, "An older refusal must not clear the newer fence")
    device.webSocket.send(
      JSON.stringify({ type: "service.uninstalled", requestId: secondId, error: "Not removed" }),
    )
    const refusalDeadline = Date.now() + 8_000
    let recovered = false

    while (Date.now() < refusalDeadline) {
      const attempt = await callSocket(ownerSocket, crypto.randomUUID(), "updateBot", [
        { botId: bot.id, runnerId: runner.runnerId },
      ])

      if (attempt.success) {
        recovered = true
        break
      }

      await Bun.sleep(250)
    }

    assert.equal(recovered, true, "The matching refusal must clear its fence")
    assert.equal(await listedOnline(), true, "A refusal must leave the runner paired")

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

    const timedOut = await successResult

    assert.equal(timedOut.success, false)
    assert.match(timedOut.error ?? "", /did not confirm/)
    assert.equal(await listedOnline(), true)
    device.webSocket.send(
      JSON.stringify({ type: "service.uninstalled", requestId: crypto.randomUUID() }),
    )
    await Bun.sleep(1_200)
    assert.equal(await listedOnline(), true, "An unknown operation must not revoke the runner")
    await mf.unsafeEvictDurableObject(FIXTURE.worker, "RunnerHub", {
      name: userId,
      webSockets: "hibernate",
    })
    const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
      name: userId,
    })

    await storage.exec(`CREATE TRIGGER fixture_uninstall_retry BEFORE UPDATE OF runner_id ON bots
      WHEN NEW.runner_id IS NULL BEGIN SELECT RAISE(FAIL, 'fixture retry'); END`)
    device.webSocket.send(JSON.stringify({ type: "service.uninstalled", requestId }))

    const deadline = Date.now() + 8_000

    while ((await listedRunners()).some((item) => item.id === runner.runnerId)) {
      if (Date.now() >= deadline) throw new Error("Late uninstall was not reconciled")

      await Bun.sleep(100)
    }

    await Bun.sleep(500)
    const beforeRetry = await storage.exec("SELECT runner_id FROM bots WHERE id = ?", bot.id)

    assert.deepEqual(beforeRetry, [{ runner_id: runner.runnerId }])
    await storage.exec("DROP TRIGGER fixture_uninstall_retry")
    let unassigned = false

    while (Date.now() < deadline) {
      const reply = await callSocket(ownerSocket, crypto.randomUUID(), "listBots")
      const current = z
        .array(z.object({ id: z.int(), runnerId: z.string().nullable() }))
        .parse(reply.result)

      if (current.find((item) => item.id === bot.id)?.runnerId === null) {
        unassigned = true
        break
      }

      await Bun.sleep(100)
    }

    assert.equal(unassigned, true, "Late uninstall must clear the bot assignment")
    const revoked = await request("/runner/connect", { headers: runnerHeaders })

    assert.equal(revoked.status, 401)

    const forgetPairing = await callSocket(ownerSocket, "forget-pair", "createRunnerPairing")
    const forgetToken = z.object({ pairToken: z.string() }).parse(forgetPairing.result).pairToken
    const forgetResponse = await json("/runner/pair", {
      pairToken: forgetToken,
      name: "Forget fixture",
    })
    const forgetRunner = z
      .object({ userId: z.string(), runnerId: z.string(), secret: z.string() })
      .parse(await forgetResponse.json())
    const forgetDevice = await request("/runner/connect", {
      headers: {
        Upgrade: "websocket",
        Authorization: `Bearer ${forgetRunner.userId}.${forgetRunner.runnerId}.${forgetRunner.secret}`,
      },
    })

    assert.ok(forgetDevice.webSocket)
    forgetDevice.webSocket.accept()
    const forgetWelcome = nextMessage(forgetDevice.webSocket, "welcome")

    forgetDevice.webSocket.send(
      JSON.stringify({
        type: "hello",
        name: "Forget fixture",
        engines: ["codex"],
        protocol: RUNNER_PROTOCOL,
        version: "0.3.1",
        capabilities: ["uninstall-service"],
      }),
    )
    await forgetWelcome
    const assigned = await callSocket(ownerSocket, "forget-assign", "updateBot", [
      { botId: bot.id, runnerId: forgetRunner.runnerId },
    ])

    assert.equal(assigned.success, true)
    const forgetRequest = nextMessage(forgetDevice.webSocket, "service.uninstall")
    const forgetTimeout = callSocket(
      ownerSocket,
      "forget-timeout",
      "uninstallRunner",
      [{ runnerId: forgetRunner.runnerId }],
      15_000,
    )

    const { requestId: forgetId } = await forgetRequest

    assert.ok(forgetId)
    assert.equal((await forgetTimeout).success, false)
    const runnerDatabases = Array.from(
      new Bun.Glob("do/*RunnerHub/*.sqlite").scanSync({ cwd: directory, onlyFiles: true }),
    ).filter((path) => !path.endsWith("metadata.sqlite"))

    assert.equal(runnerDatabases.length, 1)
    const runnerDb = new Database(join(directory, runnerDatabases[0] ?? ""), { readonly: true })

    try {
      const receipt = runnerDb.query("SELECT COUNT(*) AS count FROM _cf_KV WHERE key = ?")
      const key = `uninstall-receipt:${forgetId}`

      assert.deepEqual(receipt.get(key), { count: 1 }, "The unanswered operation must be recorded")
      const forgotten = await callSocket(ownerSocket, "forget-after-timeout", "deleteRunner", [
        { runnerId: forgetRunner.runnerId },
      ])

      assert.equal(forgotten.success, true, forgotten.error ?? "Forget was blocked")
      assert.deepEqual(receipt.get(key), { count: 0 }, "Forget must clear the pending receipt")
    } finally {
      runnerDb.close()
    }

    assert.equal(
      (await listedRunners()).some((item) => item.id === forgetRunner.runnerId),
      false,
    )
    account.webSocket.close(1000)
    console.log("PASS late uninstall confirmation revokes the runner and clears bot assignments")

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
