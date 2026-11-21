import { isString } from "@vex/core/utils/guards"
import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"

import { type BotHost, initialState, type ScheduledCallback } from "./host"

/** Test fixture: a BotAgent host over real SQLite, recording what it schedules and defers. */

/** One call to `host.schedule`. */
export interface ScheduledCall {
  when: Date | number
  callback: ScheduledCallback
  payload: unknown
}

/** The parts of a BotAgent host a test replaces. */
export interface TestHostOptions {
  name?: string
  /** Bindings by name: fakes for the ones the code under test reaches. */
  env?: Partial<Record<keyof Env, object>>
  runTurn?: BotHost["runTurn"]
  backgroundTurn?: BotHost["backgroundTurn"]
  drainQueue?: BotHost["drainQueue"]
}

/** What a capability no test wired up does when the code under test reaches it. */
function unwired(): never {
  throw new Error("This test host does not provide that capability")
}

/**
 * A host named `user-1:1` over `storage` (a test's SQLite, e.g. `@vex/test-support`), migrated
 * here. `settle()` waits for everything handed to `waitUntil`, including work that work added.
 */
export function testBotHost(storage: DurableObjectStorage, options: TestHostOptions = {}) {
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  const scheduled: ScheduledCall[] = []
  const deferred: Promise<unknown>[] = []
  const broadcasts: string[] = []
  const sql: BotHost["sql"] = <T>(
    parts: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    // SAFETY: mirrors Agent.sql's caller-supplied row contract over real SQLite.
    return storage.sql.exec(parts.join("?"), ...values).toArray() as T[]
  }

  const bindings: object = options.env ?? {}

  const host: BotHost = {
    name: options.name ?? "user-1:1",
    // SAFETY: tests fake only the bindings the code under test reaches, with the methods it calls.
    env: bindings as Env,
    storage,
    state: initialState(),
    sql,
    schedule: async (when, callback, payload) => {
      scheduled.push({ when, callback, payload })
    },
    broadcast: (message) => {
      if (isString(message)) broadcasts.push(message)
    },
    getConnections: () => [],
    waitUntil: (promise) => {
      deferred.push(promise)
    },
    runTurn: options.runTurn ?? unwired,
    backgroundTurn: options.backgroundTurn ?? unwired,
    drainQueue: options.drainQueue ?? unwired,
  }

  const settle = async () => {
    for (let seen = 0; seen < deferred.length; seen = deferred.length) {
      await Promise.allSettled(deferred.slice(seen))
    }
  }

  return { host, scheduled, deferred, broadcasts, settle }
}

/**
 * A Durable Object namespace whose every instance is `stub`, as `getAgentByName` reaches it.
 * `names` records which instances were asked for.
 */
export function fakeNamespace<Stub extends object>(stub: Stub, names: string[] = []) {
  const initialised = Object.assign(stub, { __unsafe_ensureInitialized: async () => undefined })

  return {
    idFromName: (name: string) => {
      names.push(name)

      return name
    },
    get: () => initialised,
  }
}
