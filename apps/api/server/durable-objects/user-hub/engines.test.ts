import { test, expect } from "bun:test"

import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import type { Agent } from "agents"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { HubEngines } from "./engines"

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
    expect(await engines.planUsage()).toBe(first)
    expect(reads).toBe(2)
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
