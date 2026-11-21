import { test, expect } from "bun:test"

import type { AcpCredentials } from "@vex/core/engines/acp-profiles"
import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import type { RunnerEngine } from "@vex/core/protocol/runner"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
import type { AcpModel } from "@vex/engines/acp-client"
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

test.each(["codex-auth", "claude-auth"] as const)(
  "a %s sign-in during a pending Codex fallback affects only its own credential pair",
  async (provider) => {
    const db = fixture()
    const opening = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const reads: ApiKeyProvider[] = []
    const engines = enginesFor(db, async (key) => {
      const credential = readUsageLogin(db, key)

      reads.push(key)

      if (key === "openai") {
        opening.resolve()
        await resume.promise
      }

      return credential
    })

    try {
      setUsageLogin(db, "openai", 1)
      const reading = engines.credentialsFor("codex")

      await opening.promise
      setUsageLogin(db, provider, 2)
      resume.resolve()

      const codex = provider === "codex-auth"

      expect(await reading).toEqual(
        codex
          ? { codexAuth: "fixture-2", openaiKey: null }
          : { codexAuth: null, openaiKey: "fixture-1" },
      )
      expect(reads).toEqual(
        codex ? ["codex-auth", "openai", "codex-auth"] : ["codex-auth", "openai"],
      )
    } finally {
      resume.resolve()
      db.close()
    }
  },
)

test.each([1, 2])("opening a login retries only once across %i seal changes", async (changes) => {
  const db = fixture()

  try {
    let reads = 0
    const engines = enginesFor(db, async (provider) => {
      const credential = readUsageLogin(db, provider)

      if (++reads <= changes) setUsageLogin(db, provider, reads + 1)

      return credential
    })

    setUsageLogin(db, "claude-auth", 1)
    const reading = engines.credentialsFor("claude-code").catch((cause: unknown) => cause)

    expect(await reading).toEqual(
      changes === 1
        ? { claudeAuth: "fixture-2", anthropicKey: null }
        : new Error("The sandbox login changed while it was opening. Try again."),
    )
    expect(reads).toBe(2)
  } finally {
    db.close()
  }
})

interface CliDiscoveryFixture {
  getApiKey?: (provider: ApiKeyProvider) => Promise<string | null>
  sandboxModels?: (engineId: string, credentials: AcpCredentials) => Promise<AcpModel[]>
  onlineRunnerFor?: (engineId: RunnerEngine) => Promise<string | null>
  runnerModels?: (runnerId: string, engineId: RunnerEngine) => Promise<AcpModel[]>
  loadModelFacts?: ConstructorParameters<typeof HubEngines>[0]["loadModelFacts"]
}

function unexpectedCliDiscovery(): never {
  throw new Error("Unexpected CLI discovery request")
}

function discoveryNamespace<Stub>(methods: Partial<Stub>) {
  return {
    // SAFETY: the caller supplies just the stub methods its discovery path may call.
    getByName: () => methods as Stub,
    newUniqueId: unexpectedCliDiscovery,
    idFromName: unexpectedCliDiscovery,
    idFromString: unexpectedCliDiscovery,
    get: unexpectedCliDiscovery,
    jurisdiction: unexpectedCliDiscovery,
  }
}

type SandboxStub = ReturnType<Env["SANDBOX"]["getByName"]>
type RunnerStub = ReturnType<Env["RUNNER_HUB"]["getByName"]>

/** Records the background refreshes a call schedules instead of refusing them. */
function enginesRecording(db: ReturnType<typeof fixture>, cli?: CliDiscoveryFixture) {
  const tasks: Promise<void>[] = []
  const sandbox = discoveryNamespace<SandboxStub>({
    // SAFETY: discovery only awaits the RPC result, without using proxy or disposal features.
    listModels: (cli?.sandboxModels ?? unexpectedCliDiscovery) as SandboxStub["listModels"],
  })
  const runners = discoveryNamespace<RunnerStub>({
    // SAFETY: these local fixtures resolve to the same values as the awaited RPC promises.
    onlineRunnerFor: (cli?.onlineRunnerFor ??
      unexpectedCliDiscovery) as RunnerStub["onlineRunnerFor"],
    // SAFETY: discovery only awaits the RPC result, without using proxy or disposal features.
    listModels: (cli?.runnerModels ?? unexpectedCliDiscovery) as RunnerStub["listModels"],
  })
  const engines = new HubEngines({
    ...db,
    env: {
      get AI(): never {
        throw new Error("Unexpected Workers AI access")
      },
      SANDBOX: sandbox,
      RUNNER_HUB: runners,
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
    getApiKey: cli?.getApiKey ?? (async (provider) => readUsageLogin(db, provider)),
    customCredential: async () => null,
    customProvider: () => null,
    loadModelFacts: cli?.loadModelFacts ?? (async () => null),
  })

  return { engines, tasks }
}

test("a committed Codex receipt replies before sandbox cleanup and retries a failed cleanup", async () => {
  const db = fixture()
  const attempt = { id: "attempt", revision: 1, expiresAt: Date.now() + 1_000 }
  const cleanup = Promise.withResolvers<void>()
  const tasks: Promise<void>[] = []
  const finished: string[] = []
  const sandbox = discoveryNamespace<SandboxStub>({
    // SAFETY: the fixture only uses the awaited RPC results, not the DO proxy features.
    collectDeviceLogin: (() =>
      Promise.resolve({
        status: { state: "pending" },
        attempt,
        loginFile: "fixture-login",
      })) as SandboxStub["collectDeviceLogin"],
    finishLogin: (id) => {
      finished.push(id)

      return finished.length === 1 ? cleanup.promise : Promise.resolve()
    },
  })
  const engines = new HubEngines({
    ...db,
    env: {
      SANDBOX: sandbox,
      get AI(): never {
        throw new Error("Unexpected Workers AI access")
      },
      get RUNNER_HUB(): never {
        throw new Error("Unexpected runner access")
      },
    },
    name: () => "user",
    waitUntil: (task) => {
      tasks.push(task)
    },
    getApiKey: unexpectedCliDiscovery,
    setApiKey: unexpectedCliDiscovery,
    codexLoginRevision: () => 1,
    acceptCodexLogin: async (receipt, loginFile) => {
      expect(receipt).toEqual(attempt)
      expect(loginFile).toBe("fixture-login")

      return "done"
    },
    customCredential: unexpectedCliDiscovery,
    customProvider: unexpectedCliDiscovery,
  })

  try {
    expect(await engines.engineLoginStatus({ engineId: "codex" })).toEqual({ state: "done" })
    expect(finished).toEqual([attempt.id])
    expect(tasks).toHaveLength(1)
    cleanup.reject(new Error("Transient test failure"))
    await Promise.all(tasks)
    expect(finished).toEqual([attempt.id, attempt.id])
  } finally {
    cleanup.resolve()
    db.close()
  }
})

test.each(["codex", "claude-code"] as const)(
  "CLI discovery discards and retries a %s result when its credential pair changes",
  async (engineId) => {
    const db = fixture()
    const started = Promise.withResolvers<void>()
    const retrying = Promise.withResolvers<void>()
    const oldModels = Promise.withResolvers<AcpModel[]>()
    const newModels = Promise.withResolvers<AcpModel[]>()
    const calls: { engineId: string; credentials: AcpCredentials }[] = []
    const { engines } = enginesRecording(db, {
      sandboxModels: async (id, credentials) => {
        calls.push({ engineId: id, credentials })

        if (calls.length === 1) {
          started.resolve()

          return oldModels.promise
        }

        retrying.resolve()

        return newModels.promise
      },
    })

    try {
      const codex = engineId === "codex"

      if (codex) {
        setUsageLogin(db, "codex-auth", 1)
        setUsageLogin(db, "openai", 2)
      } else {
        setUsageLogin(db, "anthropic", 1)
      }

      const listing = engines.listModels({ engineId })

      await started.promise
      setUsageLogin(db, codex ? "codex-auth" : "anthropic", codex ? null : 2)
      oldModels.resolve([{ id: "old-fixture-model", name: "Old fixture model" }])

      const retried = await Promise.race([
        retrying.promise.then(() => true),
        listing.then(() => false),
      ])

      expect(retried).toBe(true)
      expect(db.sql`SELECT models FROM model_lists`).toEqual([])
      newModels.resolve([{ id: "current-fixture-model", name: "Current fixture model" }])

      const listed = await listing

      expect(listed.map(({ id }) => id)).toEqual(["default", "current-fixture-model"])
      expect(db.sql`SELECT models FROM model_lists WHERE engine_id = ${engineId}`).toEqual([
        { models: JSON.stringify(listed) },
      ])
      expect(calls).toEqual(
        codex
          ? [
              { engineId, credentials: { codexAuth: "fixture-1", openaiKey: null } },
              { engineId, credentials: { codexAuth: null, openaiKey: "fixture-2" } },
            ]
          : [
              { engineId, credentials: { claudeAuth: null, anthropicKey: "fixture-1" } },
              { engineId, credentials: { claudeAuth: null, anthropicKey: "fixture-2" } },
            ],
      )
    } finally {
      oldModels.resolve([])
      newModels.resolve([])
      db.close()
    }
  },
)

test("CLI discovery keeps the local runner result when an independent provider changes", async () => {
  const db = fixture()
  const started = Promise.withResolvers<void>()
  const models = Promise.withResolvers<AcpModel[]>()
  const calls: { runnerId: string; engineId: RunnerEngine }[] = []
  const { engines } = enginesRecording(db, {
    onlineRunnerFor: async () => "fixture-runner",
    runnerModels: async (runnerId, engineId) => {
      calls.push({ runnerId, engineId })
      started.resolve()

      return models.promise
    },
  })

  try {
    const listing = engines.listModels({ engineId: "codex" })

    await started.promise
    setUsageLogin(db, "claude-auth", 3)
    models.resolve([{ id: "runner-fixture-model", name: "Runner fixture model" }])

    const listed = await listing

    expect(listed.map(({ id }) => id)).toEqual(["default", "runner-fixture-model"])
    expect(db.sql`SELECT models FROM model_lists WHERE engine_id = 'codex'`).toEqual([
      { models: JSON.stringify(listed) },
    ])
    expect(calls).toEqual([{ runnerId: "fixture-runner", engineId: "codex" }])
  } finally {
    models.resolve([])
    db.close()
  }
})

test("CLI discovery does not dispatch an obsolete credential opened during preparation", async () => {
  const db = fixture()
  const opening = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const calls: AcpCredentials[] = []
  const { engines } = enginesRecording(db, {
    getApiKey: async (provider) => {
      const login = readUsageLogin(db, provider)

      if (login === "fixture-1") {
        opening.resolve()
        await resume.promise
      }

      return login
    },
    sandboxModels: async (_engineId, credentials) => {
      calls.push(credentials)

      return [{ id: "prepared-fixture-model", name: "Prepared fixture model" }]
    },
  })

  try {
    setUsageLogin(db, "codex-auth", 1)

    const listing = engines.listModels({ engineId: "codex" })

    await opening.promise
    setUsageLogin(db, "codex-auth", 2)
    resume.resolve()

    expect((await listing).map(({ id }) => id)).toEqual(["default", "prepared-fixture-model"])
    expect(calls).toEqual([{ codexAuth: "fixture-2", openaiKey: null }])
  } finally {
    resume.resolve()
    db.close()
  }
})

test.each(["discovered", "stored"] as const)(
  "the picker drops %s models if the login changes while facts load",
  async (source) => {
    const db = fixture()
    const readingFacts = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const { engines } = enginesRecording(db, {
      sandboxModels: async (_engineId, credentials) => {
        const login = credentials.codexAuth

        if (!login) throw new Error("Expected fixture login")

        return [{ id: login, name: login }]
      },
      loadModelFacts: async () => {
        readingFacts.resolve()
        await resume.promise

        return null
      },
    })

    try {
      setUsageLogin(db, "codex-auth", 1)

      if (source === "stored") engines.noteCliModels("codex", [{ id: "fixture-1", name: "Old" }])

      const listing = engines.listModels({ engineId: "codex" })

      await readingFacts.promise
      setUsageLogin(db, "codex-auth", 2)
      // Hosted login replacement also drops the saved list in the credential store.
      db.sql`DELETE FROM model_lists WHERE engine_id = 'codex'`
      resume.resolve()

      expect(await listing).toEqual([])
      expect((await engines.listModels({ engineId: "codex" })).map(({ id }) => id)).toEqual([
        "default",
        "fixture-2",
      ])
    } finally {
      resume.resolve()
      db.close()
    }
  },
)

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
