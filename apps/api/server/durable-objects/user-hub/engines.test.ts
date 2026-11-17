import { test, expect } from "bun:test"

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
    getApiKey,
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
