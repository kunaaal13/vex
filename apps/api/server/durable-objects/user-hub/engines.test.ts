import { test, expect } from "bun:test"

import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import type { Agent } from "agents"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { HubEngines } from "./engines"

type VendorUsageReader = NonNullable<
  ConstructorParameters<typeof HubEngines>[0]["readVendorPlanUsage"]
>

function fixture() {
  const db = sqliteStorage()

  applyMigrations(db.storage, USER_HUB_MIGRATIONS)

  const sql: Agent<Env>["sql"] = <T>(
    parts: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    const rows = db.storage.sql.exec(parts.join("?"), ...values).toArray()

    // SAFETY: mirrors Agent.sql's caller-supplied row contract; SQLite preserves the selected columns.
    return rows as T[]
  }

  return { ...db, sql }
}

function enginesFor(
  db: ReturnType<typeof fixture>,
  getApiKey: (provider: ApiKeyProvider) => Promise<string | null>,
  customCredential: () => Promise<{
    baseUrl: string
    model: string
    apiKey: string
  } | null> = async () => null,
  customProvider: () => CustomProviderSummary | null = () => null,
  readVendorPlanUsage: VendorUsageReader = async () => {
    throw new Error("Unexpected vendor usage request")
  },
) {
  return new HubEngines({
    ...db,
    env: {
      get AI(): never {
        throw new Error("Unexpected Workers AI access")
      },
      get SANDBOX(): never {
        throw new Error("Unexpected sandbox access")
      },
      get RUNNER_HUB(): never {
        throw new Error("Unexpected runner access")
      },
    },
    name: () => "user",
    waitUntil: () => {
      throw new Error("Unexpected background task")
    },
    setApiKey: () => {
      throw new Error("Unexpected credential write")
    },
    codexLoginRevision: () => 0,
    acceptCodexLogin: () => {
      throw new Error("Unexpected device sign-in")
    },
    getApiKey,
    customCredential,
    customProvider,
    readVendorPlanUsage,
  })
}

test("plan usage reuses signed-out readings without reopening credentials", async () => {
  const db = fixture()

  try {
    let reads = 0
    const engines = enginesFor(db, async () => {
      reads++

      return null
    })
    const first = await engines.planUsage()

    expect(first.map((reading) => reading.status)).toEqual(["signed-out", "signed-out"])
    expect(await engines.planUsage()).toEqual(first)
    expect(reads).toBe(2)
  } finally {
    db.close()
  }
})

function setUsageLogin(
  db: ReturnType<typeof fixture>,
  provider: ApiKeyProvider,
  fixtureId: number | null,
) {
  if (fixtureId === null) {
    db.sql`DELETE FROM api_keys WHERE provider = ${provider}`

    return
  }

  db.storage.sql.exec(
    `INSERT INTO api_keys (provider, ciphertext, iv, last4, added_at) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT (provider) DO UPDATE SET ciphertext = excluded.ciphertext,
       iv = excluded.iv, last4 = excluded.last4`,
    provider,
    new Uint8Array([fixtureId]).buffer,
    new Uint8Array(12).fill(fixtureId).buffer,
    `fixture-${fixtureId}`,
  )
}

function readUsageLogin(db: ReturnType<typeof fixture>, provider: ApiKeyProvider): string | null {
  const [row] = db.sql<{ last4: string }>`SELECT last4 FROM api_keys WHERE provider = ${provider}`

  return row?.last4 ?? null
}

function usageFixture(login: string): Awaited<ReturnType<VendorUsageReader>> {
  return {
    status: "ok",
    plan: `plan-${login}`,
    windows: [{ label: "5h", usedPercent: login === "fixture-1" ? 100 : 10, resetsAt: null }],
    lines: [{ label: "Fixture", value: login }],
  }
}

test("stable provider plan readings are reused and only the replaced or cleared slot expires", async () => {
  const db = fixture()

  try {
    setUsageLogin(db, "claude-auth", 3)
    setUsageLogin(db, "codex-auth", 1)

    const calls: string[] = []
    const engines = enginesFor(
      db,
      async (provider) => readUsageLogin(db, provider),
      undefined,
      undefined,
      async (_provider, login) => {
        calls.push(login)

        return usageFixture(login)
      },
    )
    const initial = await engines.planUsage()

    expect(await engines.planUsage()).toEqual(initial)
    expect(calls.toSorted()).toEqual(["fixture-1", "fixture-3"])
    expect(initial.find(({ engineId }) => engineId === "codex")).toMatchObject(
      usageFixture("fixture-1"),
    )

    setUsageLogin(db, "codex-auth", 2)

    const replaced = await engines.planUsage()

    expect(replaced.find(({ engineId }) => engineId === "codex")).toMatchObject(
      usageFixture("fixture-2"),
    )
    expect(replaced.find(({ engineId }) => engineId === "claude-code")).toEqual(initial[0])

    setUsageLogin(db, "codex-auth", null)

    const cleared = await engines.planUsage()

    expect(cleared.find(({ engineId }) => engineId === "codex")).toMatchObject({
      status: "signed-out",
      plan: null,
      windows: [],
      lines: [],
    })
    expect(calls.toSorted()).toEqual(["fixture-1", "fixture-2", "fixture-3"])
  } finally {
    db.close()
  }
})

test.each(["cleared during its vendor read", "replaced while the peer still reads"])(
  "in-flight plan usage is discarded when the login is %s",
  async (change) => {
    const db = fixture()

    try {
      setUsageLogin(db, "claude-auth", 3)
      setUsageLogin(db, "codex-auth", 1)

      const cleared = change === "cleared during its vendor read"
      const blocked = cleared ? "codex-auth" : "claude-auth"
      const waiting = Promise.withResolvers<void>()
      const peerReading = Promise.withResolvers<void>()
      const resume = Promise.withResolvers<void>()
      const calls: string[] = []
      const engines = enginesFor(
        db,
        async (provider) => readUsageLogin(db, provider),
        undefined,
        undefined,
        async (provider, login) => {
          calls.push(login)

          if (provider === blocked) {
            waiting.resolve()
            await resume.promise
          } else {
            peerReading.resolve()
          }

          return usageFixture(login)
        },
      )
      const pending = cleared
        ? engines.planUsage()
        : engines
            .engineStatus()
            .then((statuses) => statuses.flatMap(({ plan }) => (plan ? [plan] : [])))

      try {
        await Promise.all([waiting.promise, peerReading.promise])

        setUsageLogin(db, "codex-auth", cleared ? null : 2)
      } finally {
        resume.resolve()
      }

      const settled = await pending

      expect(settled.find(({ engineId }) => engineId === "codex")).toMatchObject({
        status: cleared ? "signed-out" : "error",
        plan: null,
        windows: [],
        lines: [],
      })
      expect(settled.find(({ engineId }) => engineId === "claude-code")).toMatchObject(
        usageFixture("fixture-3"),
      )

      if (cleared) setUsageLogin(db, "codex-auth", 2)

      const stable = await engines.planUsage()

      expect(stable.find(({ engineId }) => engineId === "codex")).toMatchObject(
        usageFixture("fixture-2"),
      )
      expect(await engines.planUsage()).toEqual(stable)
      expect(calls.toSorted()).toEqual(["fixture-1", "fixture-2", "fixture-3"])
    } finally {
      db.close()
    }
  },
)

test("replacing a login during credential opening skips its obsolete usage read", async () => {
  const db = fixture()

  try {
    setUsageLogin(db, "codex-auth", 1)

    const opening = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const calls: string[] = []
    const engines = enginesFor(
      db,
      async (provider) => {
        const login = readUsageLogin(db, provider)

        if (login === "fixture-1") {
          opening.resolve()
          await resume.promise
        }

        return login
      },
      undefined,
      undefined,
      async (_provider, login) => {
        calls.push(login)

        return usageFixture(login)
      },
    )
    const pending = engines.planUsage()

    try {
      await opening.promise
      setUsageLogin(db, "codex-auth", 2)

      const current = await engines.planUsage()

      expect(current.find(({ engineId }) => engineId === "codex")).toMatchObject(
        usageFixture("fixture-2"),
      )
    } finally {
      resume.resolve()
    }

    expect((await pending).find(({ engineId }) => engineId === "codex")).toMatchObject({
      status: "error",
      plan: null,
      windows: [],
      lines: [],
    })
    expect((await engines.planUsage()).find(({ engineId }) => engineId === "codex")).toMatchObject(
      usageFixture("fixture-2"),
    )
    expect(calls).toEqual(["fixture-2"])
  } finally {
    db.close()
  }
})

test("subscription credentials take precedence over vendor API keys", async () => {
  const db = fixture()

  try {
    const requested: ApiKeyProvider[] = []
    const engines = enginesFor(db, async (provider) => {
      requested.push(provider)

      return "login"
    })

    expect(await engines.credentialsFor("codex")).toEqual({ codexAuth: "login", openaiKey: null })
    expect(await engines.credentialsFor("claude-code")).toEqual({
      claudeAuth: "login",
      anthropicKey: null,
    })
    expect(requested).toEqual(["codex-auth", "claude-auth"])
  } finally {
    db.close()
  }
})

test("missing subscription login falls back to the matching API key", async () => {
  const db = fixture()

  try {
    const requested: ApiKeyProvider[] = []
    const engines = enginesFor(db, async (provider) => {
      requested.push(provider)

      return provider === "openai" ? "api-key" : null
    })

    expect(await engines.credentialsFor("codex")).toEqual({ codexAuth: null, openaiKey: "api-key" })
    expect(requested).toEqual(["codex-auth", "openai"])
    expect(engines.credentialsFor("unsupported")).rejects.toThrow("No sandbox login")
  } finally {
    db.close()
  }
})

/** Records the background refreshes a call schedules instead of refusing them. */
function enginesRecording(db: ReturnType<typeof fixture>) {
  const tasks: Promise<void>[] = []
  const engines = new HubEngines({
    ...db,
    env: {
      get AI(): never {
        throw new Error("Unexpected Workers AI access")
      },
      get SANDBOX(): never {
        throw new Error("Unexpected sandbox access")
      },
      get RUNNER_HUB(): never {
        throw new Error("Unexpected runner access")
      },
    },
    name: () => "user",
    waitUntil: (task) => {
      tasks.push(task)
    },
    setApiKey: () => {
      throw new Error("Unexpected credential write")
    },
    codexLoginRevision: () => 0,
    acceptCodexLogin: () => {
      throw new Error("Unexpected device sign-in")
    },
    getApiKey: async () => null,
    customCredential: async () => null,
    customProvider: () => null,
  })

  return { engines, tasks }
}

function saveWorkersModels(db: ReturnType<typeof fixture>, models: unknown, at = Date.now()) {
  db.sql`INSERT INTO model_lists (engine_id, models, fetched_at)
    VALUES ('workers-ai', ${JSON.stringify(models)}, ${at})
    ON CONFLICT (engine_id) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at`
}

const WORKERS_ROWS = [
  { id: "@cf/openai/gpt-oss-120b", label: "openai/gpt-oss-120b", toolCalling: true },
  { id: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b", label: "r1", toolCalling: false },
  // A row saved before the parser recorded capability at all.
  { id: "@cf/legacy/unknown-flag", label: "legacy" },
]

test("a stored catalog row answers for one model, and only when it is fresh", async () => {
  const db = fixture()

  try {
    const { engines, tasks } = enginesRecording(db)

    saveWorkersModels(db, WORKERS_ROWS)

    expect(await engines.workersModelSupported({ model: "@cf/openai/gpt-oss-120b" })).toBe(true)
    expect(
      await engines.workersModelSupported({
        model: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
      }),
    ).toBe(false)
    // A row that does not name the model, or names it without a flag, is not evidence either way.
    expect(await engines.workersModelSupported({ model: "@cf/legacy/unknown-flag" })).toBeNull()
    expect(await engines.workersModelSupported({ model: "@cf/qwen/qwq-32b" })).toBeNull()
    expect(tasks).toHaveLength(0)

    saveWorkersModels(db, WORKERS_ROWS, Date.now() - 7 * 60 * 60_000)

    expect(await engines.workersModelSupported({ model: "@cf/openai/gpt-oss-120b" })).toBeNull()
    expect(tasks).toHaveLength(1)
  } finally {
    db.close()
  }
})

test("no stored catalog row is unknown, and the picker leaves out models that cannot call tools", async () => {
  const db = fixture()

  try {
    const { engines } = enginesRecording(db)

    expect(await engines.workersModelSupported({ model: "@cf/openai/gpt-oss-120b" })).toBeNull()

    saveWorkersModels(db, WORKERS_ROWS)

    expect((await engines.listModels({ engineId: "workers-ai" })).map((model) => model.id)).toEqual(
      ["@cf/openai/gpt-oss-120b"],
    )
  } finally {
    db.close()
  }
})
