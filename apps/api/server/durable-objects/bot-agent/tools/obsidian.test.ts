import { expect, test } from "bun:test"

import type { ToolCallRequest } from "@vex/core/engines/engine"
import type { ObsidianVault, RunnerObsidianInput } from "@vex/core/plugins/obsidian"

import { runObsidianTool } from "./obsidian"

const USER = "fixture-user"
const BOT = 7
const VAULT: ObsidianVault = {
  id: 8,
  name: "Fixture vault",
  path: "/fixture/vault",
  runnerId: "fixture-runner",
  botIds: [BOT],
  writable: true,
}
const CALL: ToolCallRequest = {
  callId: "fixture-call",
  name: "create_obsidian_file",
  input: { vaultId: VAULT.id, path: "fixture.md", content: "fixture content" },
}

type Lookup = "hub" | "grants"

function fixture(holdAt?: Lookup) {
  const stop = new AbortController()
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const lookups: Lookup[] = []
  const calls: RunnerObsidianInput[] = []
  const visit = async (lookup: Lookup) => {
    lookups.push(lookup)

    if (holdAt === lookup) {
      entered.resolve()
      await resume.promise
    }
  }
  const userHub = {
    idFromName: (name: string) => {
      expect(name).toBe(USER)

      return { name, toString: () => name, equals: (other: DurableObjectId) => other.name === name }
    },
    get: (_id: DurableObjectId) => ({
      __unsafe_ensureInitialized: () => visit("hub"),
      obsidianVaultsForBot: async (input: { botId: number }) => {
        expect(input).toEqual({ botId: BOT })
        await visit("grants")

        return [VAULT]
      },
    }),
  }
  const runnerHub = {
    getByName: (name: string) => {
      expect(name).toBe(USER)

      return {
        obsidian: async (input: RunnerObsidianInput) => {
          calls.push(input)

          return "fixture result"
        },
      }
    },
  }
  const host = {
    env: {
      // SAFETY: the SDK only uses idFromName/get and awaits the supplied initializer and grant RPC.
      USER_HUB: userHub as Env["USER_HUB"],
      // SAFETY: the tool only uses getByName and awaits the supplied Obsidian RPC.
      RUNNER_HUB: runnerHub as Env["RUNNER_HUB"],
    },
  }

  return {
    stop,
    entered: entered.promise,
    resume: resume.resolve,
    lookups,
    calls,
    run: () => runObsidianTool(host, { botId: BOT, userId: USER, stop }, CALL),
  }
}

test("a stopped turn never starts a vault lookup", async () => {
  const { stop, lookups, calls, run } = fixture()
  const stopped = new Error("Stopped fixture turn")

  stop.abort(stopped)

  const result = await Promise.allSettled([run()])

  expect(result).toEqual([{ status: "rejected", reason: stopped }])
  expect(lookups).toEqual([])
  expect(calls).toEqual([])
})

test.each(["hub", "grants"] as const)(
  "a Stop while waiting for %s prevents new Obsidian RPCs",
  async (lookup) => {
    const { stop, entered, resume, lookups, calls, run } = fixture(lookup)
    const stopped = new Error("Stopped fixture turn")
    const pending = Promise.allSettled([run()])

    await entered
    stop.abort(stopped)
    resume()

    expect(await pending).toEqual([{ status: "rejected", reason: stopped }])
    expect(lookups).toEqual(lookup === "hub" ? ["hub"] : ["hub", "grants"])
    expect(calls).toEqual([])
  },
)

test("an active turn with write access still runs the requested Obsidian action", async () => {
  const { calls, run } = fixture()

  expect(await run()).toEqual({ ok: true, output: "fixture result" })
  expect(calls).toEqual([
    {
      runnerId: VAULT.runnerId,
      path: VAULT.path,
      action: { kind: "create", path: "fixture.md", content: "fixture content" },
    },
  ])
})
