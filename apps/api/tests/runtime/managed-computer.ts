import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"

import { Bot } from "@vex/core/bots/schema"
import { ManagedComputerStatus, RunnerSummary } from "@vex/core/protocol/runner"
import { Response as RuntimeResponse } from "miniflare"
import { z } from "zod"

import { callSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "cloud_computer_fixture"
const MACHINE = "m_runtime_fixture"
const KEY = "ibk_fixture_never_a_credential"
const Operation = (id: string) => ({ id, machineId: MACHINE, state: "succeeded", error: null })

/** Pairing before the fixture runner exists. */
async function runnerNotReady(_token: string): Promise<void> {
  throw new Error("Runner fixture is not ready")
}

/** Uses the real account socket, runner transport and durable storage with an isolated provider fixture. */
export async function checkManagedComputer(directory: string) {
  const { publicKey } = generateKeyPairSync("ed25519")
  const release = {
    installerSha256: "a".repeat(64),
    publicKey: publicKey.export({ type: "spki", format: "pem" }).trimEnd(),
    minimumSequence: 27,
  }
  let provisioned = 0
  let removed = 0
  let setupAttempts = 0
  let failFirstLookup = true
  const firstRemoval = Promise.withResolvers<void>()
  const finishRemoval = Promise.withResolvers<void>()
  const firstSetup = Promise.withResolvers<void>()
  const finishFirstSetup = Promise.withResolvers<void>()
  let pair = runnerNotReady
  const { mf, worker, db, outbound } = await startWorker(directory, {
    plan: "plan_cloud_fixture",
    reply: "Cloud fixture",
    instaboxKey: KEY,
    managedRunnerRelease: release,
    async respond(request) {
      const url = new URL(request.url)

      if (url.origin !== "https://api.instabox.sh") return null

      assert.equal(request.headers.get("X-API-Key"), KEY)

      if (url.pathname === "/v1/machines") {
        if (request.method === "GET") {
          if (failFirstLookup) {
            failFirstLookup = false

            return new RuntimeResponse(null, { status: 503 })
          }

          return RuntimeResponse.json({ machines: [], nextCursor: null })
        }

        provisioned++
        const input = z
          .object({
            vcpus: z.literal(2),
            memMiB: z.literal(4096),
            autoSuspendAfterSeconds: z.literal(300),
            vault: z.literal(false),
            secrets: z.tuple([]),
            envSecrets: z.tuple([]),
            persistentDiskGiB: z.undefined().optional(),
          })
          .parse(await request.json())

        assert.equal(input.persistentDiskGiB, undefined)
        assert.ok(request.headers.get("Idempotency-Key"))

        return RuntimeResponse.json(Operation("create_op"), { status: 202 })
      }

      if (url.pathname.startsWith("/v1/operations/")) {
        return RuntimeResponse.json(Operation(url.pathname.split("/").at(-1) ?? ""))
      }

      if (url.pathname.startsWith(`/v1/machines/${MACHINE}/activity-leases/`)) {
        if (request.method === "DELETE") return new RuntimeResponse(null, { status: 204 })

        return RuntimeResponse.json({
          id: url.pathname.split("/").at(-1),
          machineId: MACHINE,
          expiresAt: new Date(Date.now() + 180_000).toISOString(),
        })
      }

      if (url.pathname === `/v1/machines/${MACHINE}/exec`) {
        setupAttempts++
        const input = z
          .object({ argv: z.array(z.string()), stdin: z.string() })
          .parse(await request.json())
        const token = input.stdin.trim()

        assert.equal(input.argv.join(" ").includes(token), false)
        assert.ok(input.argv[2]?.includes("sha256sum --check --status"))
        assert.ok(input.argv[2]?.includes("--require-signed --pair-stdin"))
        const { installerSha256, ...trust } = release

        assert.deepEqual(input.argv.slice(4), [
          FIXTURE.origin,
          installerSha256,
          JSON.stringify(trust),
        ])

        if (setupAttempts === 1) {
          firstSetup.resolve()
          await finishFirstSetup.promise

          return RuntimeResponse.json({ exitCode: 1, timedOut: false })
        }

        await pair(token)

        return RuntimeResponse.json({ exitCode: 0, timedOut: false })
      }

      if (url.pathname === `/v1/machines/${MACHINE}` && request.method === "DELETE") {
        removed++
        assert.equal(request.headers.get("X-Confirm-Delete"), MACHINE)
        firstRemoval.resolve()
        await finishRemoval.promise

        return RuntimeResponse.json(Operation("remove_op"), { status: 202 })
      }

      throw new Error(`Unexpected InstaBox fixture request: ${request.method} ${url.pathname}`)
    },
  })

  try {
    const token = await seedOwnerSession(db, {
      userId: USER,
      email: FIXTURE.email,
      token: FIXTURE.token,
    })
    const headers = { Authorization: `Bearer ${token}`, Origin: FIXTURE.origin }
    const read = async (path: string) => {
      const response = await worker.fetch(`${FIXTURE.origin}/api/v1/${path}`, { headers })

      assert.equal(response.status, 200, await response.clone().text())

      return response.json()
    }
    const state = async () => ManagedComputerStatus.parse(await read("managed-computer"))
    const upgraded = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${USER}`, {
      headers: { ...headers, Upgrade: "websocket" },
    })
    const initialSocket = upgraded.webSocket

    assert.equal(upgraded.status, 101)
    assert.ok(initialSocket)
    let socket = initialSocket

    socket.accept()

    try {
      const provision = () => callSocket(socket, crypto.randomUUID(), "provisionManagedComputer")
      const remove = () => callSocket(socket, crypto.randomUUID(), "removeManagedComputer")
      const createCloudBot = (name: string) =>
        callSocket(socket, crypto.randomUUID(), "createBot", [
          { name, role: "Test cloud placement", computer: { kind: "cloud", engineId: "codex" } },
        ])

      assert.deepEqual(await state(), { state: "unavailable" })
      const unentitled = await provision()

      assert.equal(unentitled.success, false)
      assert.match(unentitled.error ?? "", /active Vex subscription/)
      assert.equal(provisioned, 0)

      await db
        .prepare(
          "INSERT INTO whop_buyers (email, member_id, user_id, paid_until, checked_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(FIXTURE.email, "member_cloud_fixture", USER, Date.now() + 86_400_000, Date.now())
        .run()

      pair = async (pairToken) => {
        const registered = await worker.fetch(`${FIXTURE.origin}/runner/pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "InstaBox", pairToken }),
        })

        assert.equal(registered.status, 200, await registered.clone().text())
      }

      assert.deepEqual(await state(), { state: "available" })
      const failedLookup = await provision()

      assert.equal(failedLookup.success, false)
      assert.match(failedLookup.error ?? "", /could not complete the cloud computer request/)
      assert.equal((await state()).state, "setting-up")

      const incompleteRemoval = await remove()

      assert.equal(incompleteRemoval.success, false)
      assert.match(incompleteRemoval.error ?? "", /Retry setup before removing it/)
      assert.equal(provisioned, 0)
      assert.equal(removed, 0)

      const installing = createCloudBot("Cloud fixture one")

      try {
        const started = await Promise.race([
          firstSetup.promise.then(() => true),
          installing.then(() => false),
        ])

        assert.equal(started, true, "setup must resume after an incomplete removal")

        const concurrent = await provision()

        assert.equal(concurrent.success, false)
        assert.match(concurrent.error ?? "", /already being updated/)
      } finally {
        finishFirstSetup.resolve()
      }

      const failedInstall = await installing

      assert.equal(failedInstall.success, false)
      assert.match(failedInstall.error ?? "", /could not install/)
      assert.equal((await state()).state, "setting-up")
      const ready = await createCloudBot("Cloud fixture one")

      assert.equal(ready.success, true, ready.error ?? "Provisioning failed")

      const [runner] = RunnerSummary.array().parse(await read("runners"))
      const firstBot = Bot.parse(ready.result)

      assert.ok(runner)
      assert.equal(runner.name, "Vex cloud computer")
      assert.deepEqual(await state(), { state: "ready", runnerId: runner.id })
      assert.equal(firstBot.runnerId, runner.id)
      assert.equal(firstBot.engineId, "codex")
      const repeated = await createCloudBot("Cloud fixture two")

      assert.equal(repeated.success, true, repeated.error ?? "Repeated provisioning failed")
      assert.equal(Bot.parse(repeated.result).runnerId, runner.id)
      assert.equal(provisioned, 1)
      assert.equal(setupAttempts, 2)

      const storage = await mf.unsafeGetDurableObjectStorage(FIXTURE.worker, "UserHub", {
        name: USER,
      })

      await storage.exec(`CREATE TRIGGER fixture_block_unassign BEFORE UPDATE OF runner_id ON bots
        WHEN NEW.runner_id IS NULL BEGIN SELECT RAISE(FAIL, 'fixture interruption'); END`)
      const removing = remove()

      try {
        await Promise.race([firstRemoval.promise, removing])
        const concurrentSave = await callSocket(socket, crypto.randomUUID(), "updateBot", [
          { botId: firstBot.id, runnerId: runner.id },
        ])

        assert.equal(concurrentSave.success, false)
        assert.match(concurrentSave.error ?? "", /already being updated/)
      } finally {
        finishRemoval.resolve()
      }

      const interrupted = await removing

      assert.equal(interrupted.success, false)
      assert.equal(removed, 1)
      assert.deepEqual(await state(), { state: "removing", runnerId: runner.id })
      await storage.exec("DROP TRIGGER fixture_block_unassign")
      socket.close()
      await mf.unsafeEvictDurableObject(FIXTURE.worker, "UserHub", {
        name: USER,
        webSockets: "close",
      })
      const reconnected = await worker.fetch(`${FIXTURE.origin}/agents/user-hub/${USER}`, {
        headers: { ...headers, Upgrade: "websocket" },
      })

      const nextSocket = reconnected.webSocket

      assert.ok(nextSocket)
      socket = nextSocket
      socket.accept()

      const deletion = await remove()

      assert.equal(deletion.success, true, deletion.error ?? "Removal failed")
      assert.equal(removed, 1)
      assert.deepEqual(await state(), { state: "available" })
      assert.deepEqual(await read("runners"), [])
      const bots = Bot.array().parse(
        (await callSocket(socket, crypto.randomUUID(), "listBots")).result,
      )

      assert.equal(bots.find((bot) => bot.id === firstBot.id)?.runnerId, null)
      const stale = await callSocket(socket, crypto.randomUUID(), "updateBot", [
        { botId: firstBot.id, runnerId: runner.id },
      ])

      assert.equal(stale.success, false)
      assert.match(stale.error ?? "", /paired computer/)
      assert.deepEqual(outbound, [])
    } finally {
      if (socket.readyState === 1) socket.close()
    }
  } finally {
    await mf.dispose()
  }

  console.log("PASS paid cloud computer setup, retry, pairing, and removal through the Worker")
}
