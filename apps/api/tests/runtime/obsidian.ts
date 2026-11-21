import assert from "node:assert/strict"
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { ThreadReplay } from "@vex/core/chat/history-schema"
import { ObsidianVault } from "@vex/core/plugins/obsidian"
import { RUNNER_PROTOCOL, ToRunner } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { Response } from "miniflare"
import { z } from "zod"

import { runObsidianAction } from "../../../../packages/runner/src/obsidian"
import { callSocket, type RuntimeSocket } from "./socket"
import { FIXTURE, seedOwnerSession, startWorker } from "./worker-harness"

const USER = "obsidian_runtime_owner"
const MODEL = `import { WorkerEntrypoint } from "cloudflare:workers"
export class Model extends WorkerEntrypoint {
  models() { return [] }
  run(_model, input) {
    const messages = input.messages ?? []
    const raw = messages.findLast((message) => message.role === "user")?.content
    const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "")
    const action = text.match(/VEX_FIXTURE (\\{[^\\n]*\\})/)
    const requested = action && JSON.parse(action[1])
    const available = input.tools?.some((item) => item.function?.name === requested?.name)
    const answered = messages.some((message) => message.role === "tool")
    const call = requested && available && !answered
    const message = call
      ? { content: "", tool_calls: [{ id: "vault_call", type: "function",
          function: { name: requested.name, arguments: JSON.stringify(requested.args) } }] }
      : { content: requested && !available ? "Vault tool unavailable." : "Fixture reply." }
    return Response.json({
      choices: [{ index: 0, message: { role: "assistant", ...message },
        finish_reason: call ? "tool_calls" : "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
    })
  }
}`

/** Uses the real Worker, tool permission gate and runner vault operations with a synthetic vault. */
export async function checkObsidian(directory: string): Promise<void> {
  const { mf, worker, db, outbound } = await startWorker(directory, {
    plan: "plan_unconfigured_fixture",
    reply: "Fixture reply.",
    modelScript: MODEL,
    async respond(outgoing) {
      return outgoing.url === "https://models.dev/api.json" ? Response.json({}) : null
    },
  })
  const sockets: RuntimeSocket[] = []
  const authenticated = { Authorization: `Bearer ${FIXTURE.token}`, Origin: FIXTURE.origin }

  function request(path: string, method = "GET", body?: unknown, headers = authenticated) {
    return worker.fetch(`${FIXTURE.origin}${path}`, {
      method,
      headers: { ...headers, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  }

  async function connect(path: string, headers = authenticated) {
    const response = await worker.fetch(`${FIXTURE.origin}${path}`, {
      headers: { ...headers, Upgrade: "websocket" },
    })

    assert.equal(response.status, 101)
    const socket = response.webSocket

    assert.ok(socket)
    socket.accept()
    sockets.push(socket)

    return socket
  }

  try {
    const parent = await realpath(directory)
    const root = join(parent, "Test vault")
    const vaults = "/api/obsidian/vaults"

    await mkdir(join(root, ".obsidian"), { recursive: true })
    await writeFile(join(root, "Ideas.md"), "# A telescope is worth building.")
    await writeFile(join(parent, "Private.md"), "Outside the allowed vault")
    await symlink(join(parent, "Private.md"), join(root, "Outside.md"))
    await seedOwnerSession(db, { userId: USER, email: FIXTURE.email, token: FIXTURE.token })
    await seedOwnerSession(db, {
      userId: "other_account",
      email: "other@example.test",
      token: "other-session-never-a-live-credential-123456",
    })
    const hub = await connect(`/agents/user-hub/${USER}`)
    const roster = await callSocket(hub, crypto.randomUUID(), "listBots")
    const bot = z
      .array(z.object({ id: z.int(), kind: z.string() }))
      .parse(roster.result)
      .find(({ kind }) => kind === "vector")

    assert.ok(bot)
    const pairing = await callSocket(hub, crypto.randomUUID(), "createRunnerPairing")
    const { pairToken } = z.object({ pairToken: z.string() }).parse(pairing.result)
    const paired = await request("/runner/pair", "POST", { pairToken, name: "Vault computer" })

    assert.equal(paired.status, 200)
    const runner = z.object({ runnerId: z.string(), secret: z.string() }).parse(await paired.json())
    const runnerSocket = await connect("/runner/connect", {
      ...authenticated,
      Authorization: `Bearer ${USER}.${runner.runnerId}.${runner.secret}`,
    })

    const ready = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Runner did not connect")), 5_000)

      runnerSocket.addEventListener("message", ({ data }) => {
        if (typeof data !== "string") return

        const parsed = ToRunner.safeParse(JSON.parse(data))

        if (!parsed.success) return

        const message = parsed.data

        if (message.type === "welcome") {
          clearTimeout(timeout)
          resolve()
        }

        if (message.type !== "obsidian.call") return

        const answer = (fields: { output: string } | { error: string }) =>
          runnerSocket.send(
            JSON.stringify({ type: "obsidian.result", requestId: message.requestId, ...fields }),
          )

        void runObsidianAction(message.path, message.action, parent).then(
          (output) => answer({ output }),
          (failure: unknown) => answer({ error: errorMessage(failure, "Vault action failed") }),
        )
      })
    })

    runnerSocket.send(
      JSON.stringify({
        type: "hello",
        name: "Vault computer",
        engines: [],
        protocol: RUNNER_PROTOCOL,
        version: "0.3.1",
        capabilities: ["obsidian"],
      }),
    )
    await ready

    const config = {
      name: "Test vault",
      path: root,
      runnerId: runner.runnerId,
      botIds: [bot.id],
      writable: false,
    }
    const unsigned = { Origin: FIXTURE.origin, Authorization: "" }
    const other = {
      Origin: FIXTURE.origin,
      Authorization: "Bearer other-session-never-a-live-credential-123456",
    }

    assert.equal((await request(vaults, "GET", undefined, unsigned)).status, 401)
    assert.equal((await request(vaults, "POST", { ...config, botIds: [999] })).status, 400)

    const connected = await request(vaults, "POST", config)

    assert.equal(connected.status, 201, await connected.clone().text())
    const vault = ObsidianVault.parse(await connected.json())
    const location = `${vaults}/${vault.id}`

    assert.equal(vault.path, root)
    assert.equal((await request(vaults, "POST", config)).status, 400)
    assert.deepEqual(await (await request(vaults, "GET", undefined, other)).json(), [])
    assert.equal(
      (await request(location, "PATCH", { botIds: [], writable: true }, other)).status,
      400,
    )

    const chat = await connect(`/agents/bot-agent/${USER}:${bot.id}`)

    async function say(threadId: number, text: string) {
      const sent = await callSocket(chat, crypto.randomUUID(), "send", [
        { threadId, clientId: crypto.randomUUID(), text },
      ])

      assert.equal(sent.success, true, sent.error ?? "send failed")
    }

    async function start(name: string, args: object) {
      const opened = await callSocket(chat, crypto.randomUUID(), "createThread")
      const { id } = z.object({ id: z.int().positive() }).parse(opened.result)

      await say(
        id,
        `Use this vault tool. VEX_FIXTURE ${JSON.stringify({ name, args: { vaultId: vault.id, ...args } })}`,
      )

      return id
    }

    async function waitFor<T>(
      id: number,
      label: string,
      select: (events: ThreadReplay["events"]) => T | undefined,
    ) {
      const deadline = Date.now() + 10_000

      while (Date.now() < deadline) {
        const replay = await callSocket(chat, crypto.randomUUID(), "subscribe", [
          { threadId: id, fromSeq: 0 },
        ])
        const found = select(ThreadReplay.parse(replay.result).events)

        if (found !== undefined) return found

        await Bun.sleep(30)
      }

      throw new Error(`Timed out waiting for ${label}`)
    }

    function toolResult(id: number, afterApproval = false) {
      return waitFor(id, "vault tool outcome", (events) => {
        const record = events.findLast(
          ({ event }) =>
            event.type === "tool_end" &&
            (!afterApproval ||
              !(typeof event.output === "string" && event.output.startsWith("PAUSE AND ASK"))),
        )

        return record?.event.type === "tool_end" ? record.event : undefined
      })
    }

    const search = await toolResult(await start("search_obsidian_vault", { query: "" }))

    assert.equal(search.ok, true)
    assert.match(z.string().parse(search.output), /Ideas\.md/)
    assert.doesNotMatch(z.string().parse(search.output), /Outside\.md/)
    const read = await toolResult(await start("read_obsidian_file", { path: "Ideas.md" }))

    assert.equal(read.ok, true)
    assert.match(z.string().parse(read.output), /telescope/)
    assert.equal(
      (await toolResult(await start("read_obsidian_file", { path: "Outside.md" }))).ok,
      false,
    )

    const readOnly = await start("create_obsidian_file", {
      path: "Denied.md",
      content: "# Read only",
    })

    await waitFor(readOnly, "read-only tool catalog", (events) =>
      events.find(
        ({ event }) => event.type === "text" && event.delta.includes("Vault tool unavailable."),
      ),
    )

    assert.equal(
      (await request(location, "PATCH", { botIds: [bot.id], writable: true })).status,
      200,
    )

    const outputs = new Map([
      ["Web capture.md", "# Telescope guide\n\nSource https://example.test/telescope"],
      ["Ideas.base", "views:\n  - type: table\n    name: Ideas\n"],
      ["Ideas.canvas", '{"edges":[]}'],
    ])

    for (const [path, content] of outputs) {
      const write = await start("create_obsidian_file", { path, content })

      await waitFor(write, "vault write approval", (events) =>
        events.find(
          ({ event }) =>
            event.type === "text" && event.delta.includes(path) && event.delta.includes("yes"),
        ),
      )
      await assert.rejects(readFile(join(root, path), "utf8"), { code: "ENOENT" })
      await say(write, "Yes")
      const result = await toolResult(write, true)

      assert.equal(result.ok, true, JSON.stringify(result.output))
      assert.equal(await readFile(join(root, path), "utf8"), content)
    }

    for (const [path, content] of [
      ["Broken.base", "views: ["],
      ["Broken.canvas", '{"nodes":[{"id":"1","type":"text","x":0,"y":0,"width":1,"height":1}]}'],
    ] as const) {
      const invalid = await start("create_obsidian_file", { path, content })

      await waitFor(invalid, "format test approval", (events) =>
        events.find(
          ({ event }) =>
            event.type === "text" && event.delta.includes(path) && event.delta.includes("yes"),
        ),
      )
      await say(invalid, "Yes")
      assert.equal((await toolResult(invalid, true)).ok, false)
      await assert.rejects(readFile(join(root, path)), { code: "ENOENT" })
    }

    const stale = await start("replace_obsidian_file", {
      path: "Ideas.md",
      revision: "0".repeat(64),
      content: "# Stale edit",
    })

    await waitFor(stale, "edit approval", (events) =>
      events.find(
        ({ event }) =>
          event.type === "text" && event.delta.includes("Ideas.md") && event.delta.includes("yes"),
      ),
    )
    await say(stale, "Yes")
    assert.equal((await toolResult(stale, true)).ok, false)
    assert.match(await readFile(join(root, "Ideas.md"), "utf8"), /telescope/)

    const original = z
      .object({ revision: z.string() })
      .parse(JSON.parse(z.string().parse(read.output)))
    const edit = await start("replace_obsidian_file", {
      path: "Ideas.md",
      revision: original.revision,
      content: "# Updated telescope note",
    })

    await waitFor(edit, "valid edit approval", (events) =>
      events.find(
        ({ event }) =>
          event.type === "text" && event.delta.includes("Ideas.md") && event.delta.includes("yes"),
      ),
    )
    await say(edit, "Yes")
    assert.equal((await toolResult(edit, true)).ok, true)
    assert.equal(await readFile(join(root, "Ideas.md"), "utf8"), "# Updated telescope note")

    const never = await callSocket(hub, crypto.randomUUID(), "addStandingPermission", [
      { effect: "deny", policy: "Never write files" },
    ])

    assert.equal(never.success, true, never.error ?? "Request failed")
    const blocked = await toolResult(
      await start("create_obsidian_file", { path: "Blocked.md", content: "# Blocked" }),
    )

    assert.equal(blocked.ok, false)
    assert.match(z.string().parse(blocked.output), /Never rule/)
    await assert.rejects(readFile(join(root, "Blocked.md")), { code: "ENOENT" })

    const bound = await callSocket(hub, crypto.randomUUID(), "addStandingPermission", [
      { effect: "deny", policy: "Never use move_obsidian_file" },
    ])

    assert.equal(bound.success, true, bound.error ?? "Request failed")
    assert.equal(
      z.object({ toolPattern: z.string() }).parse(bound.result).toolPattern,
      "move_obsidian_file",
    )

    async function createBot(name: string) {
      const created = await callSocket(hub, crypto.randomUUID(), "createBot", [{ name, role: "" }])

      assert.equal(created.success, true, created.error ?? "Request failed")

      return z.object({ id: z.int().positive() }).parse(created.result).id
    }

    const soonDeleted = await createBot("Vault grant fixture")

    assert.equal(
      (await request(location, "PATCH", { botIds: [bot.id, soonDeleted], writable: true })).status,
      200,
    )
    const deleted = await callSocket(hub, crypto.randomUUID(), "deleteBot", [
      { botId: soonDeleted },
    ])

    assert.equal(deleted.success, true, deleted.error ?? "Request failed")
    const replacement = await createBot("Replacement fixture")

    assert.ok(replacement > soonDeleted)

    const afterDeletion = ObsidianVault.array().parse(await (await request(vaults)).json())

    assert.deepEqual(afterDeletion.find(({ id }) => id === vault.id)?.botIds, [bot.id])

    assert.equal((await request(location, "PATCH", { botIds: [], writable: true })).status, 200)

    const revoked = await start("read_obsidian_file", { path: "Ideas.md" })

    await waitFor(revoked, "revoked vault access", (events) =>
      events.find(
        ({ event }) => event.type === "text" && event.delta.includes("Vault tool unavailable."),
      ),
    )
    assert.equal((await request(location, "DELETE")).status, 204)
    assert.deepEqual(await (await request(vaults)).json(), [])
    assert.equal(await readFile(join(root, "Ideas.canvas"), "utf8"), outputs.get("Ideas.canvas"))
    assert.ok(
      outbound.every((url) => url === "https://models.dev/api.json"),
      outbound.join("\n"),
    )
    console.log("Obsidian vault connection, account isolation, permissions and real files passed.")
  } finally {
    for (const socket of sockets) socket.close()

    await mf.dispose()
  }
}
