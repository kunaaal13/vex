import { type AcpCredentials, CLI_CREDENTIAL_PROVIDERS } from "@vex/core/engines/acp-profiles"
import {
  CUSTOM_ENGINE_ID,
  ENGINES,
  type EngineProfile,
  engineById,
} from "@vex/core/engines/catalog"
import type { LoginPrompt } from "@vex/core/engines/cli-login"
import type { CustomProviderSummary } from "@vex/core/engines/custom-provider"
import {
  CLAUDE_HOSTED_LOGIN_PAUSED,
  type EngineLoginInput,
  type EngineLoginStatus,
  type SubmitEngineLoginInput,
} from "@vex/core/engines/login-schema"
import { toolCallingModels } from "@vex/core/engines/model-catalogs"
import { modelFacts, withFacts } from "@vex/core/engines/model-facts"
import type {
  ListModelsInput,
  ModelFactsInput,
  WorkersModelInput,
} from "@vex/core/engines/models-schema"
import { type ModelFacts, ModelInfo } from "@vex/core/engines/models-schema"
import type { PlanUsage } from "@vex/core/engines/plan-usage-schema"
import { presetFor, presetModelsArePublic } from "@vex/core/engines/presets"
import type { ClearEngineFailuresInput, NoteEngineFailureInput } from "@vex/core/engines/status"
import { type EngineStatus } from "@vex/core/engines/status"
import { RunnerEngine } from "@vex/core/protocol/runner"
import {
  type ApiKeyProvider,
  type ApiKeySummary,
  CloudflareGatewayCredential,
  type SetApiKeyInput,
} from "@vex/core/vault/key-schema"
import type { AcpModel } from "@vex/engines/acp-client"
import { listModels } from "@vex/engines/model-lists"
import { loadModelsDev } from "@vex/engines/models-dev"
import { readClaudeUsage, readCodexUsage } from "@vex/engines/plan-usage-fetch"
import {
  clearEngineFailures,
  engineFailures,
  noteEngineFailure,
} from "@vex/server/chat/engine-fallback-store"
import type { Agent } from "agents"

import type { DeviceLoginAttempt } from "../sandbox/login"
import type { DeviceLoginAcceptance } from "./credentials"

type PlanProvider = "claude-auth" | "codex-auth"

interface VersionedPlanUsage {
  revision: string | null
  usage: PlanUsage
}

interface PreparedPlanUsage {
  provider: PlanProvider
  engineId: PlanUsage["engineId"]
  revision: string | null
  checkedAt: number
  usage: PlanUsage | null
}

interface VersionedModelList {
  version: string | null
  models: ModelInfo[]
}

interface EngineCapabilities {
  env: Pick<Env, "SANDBOX" | "RUNNER_HUB" | "AI">
  name(): string
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  waitUntil(task: Promise<void>): void
  getApiKey(provider: ApiKeyProvider): Promise<string | null>
  setApiKey(input: SetApiKeyInput): Promise<ApiKeySummary>
  codexLoginRevision(): number
  acceptCodexLogin(attempt: DeviceLoginAttempt, file: string | null): Promise<DeviceLoginAcceptance>
  /** The user's own endpoint, when one is stored. */
  customProvider(): CustomProviderSummary | null
  customCredential(): Promise<{ baseUrl: string; model: string; apiKey: string } | null>
  readVendorPlanUsage?(
    provider: PlanProvider,
    login: string,
    now: number,
  ): ReturnType<typeof readCodexUsage>
  loadModelFacts?: typeof loadModelsDev
}

const MODEL_LIST_TTL_MS = 6 * 60 * 60_000
const PLAN_USAGE_TTL_MS = 2 * 60_000
const BOT_PLAN_USAGE_TTL_MS = 10 * 60_000

const PLAN_ENGINES = [
  { engineId: "claude-code", provider: "claude-auth", read: readClaudeUsage },
  { engineId: "codex", provider: "codex-auth", read: readCodexUsage },
] as const

function emptyPlanUsage(
  engineId: PlanUsage["engineId"],
  status: "signed-out" | "error",
  checkedAt: number,
): PlanUsage {
  return { engineId, status, plan: null, windows: [], lines: [], checkedAt }
}

/** Owns hosted sign-in, model discovery and account-wide engine health. */
export class HubEngines {
  private readonly refreshing = new Set<string>()
  private readonly planUsageCache = new Map<PlanProvider, VersionedPlanUsage>()

  constructor(private readonly deps: EngineCapabilities) {}

  /** Starts this user's container if needed and reports which engine CLIs it has. */
  async checkSandbox(): Promise<{ running: boolean; codex: string; claude: string }> {
    const sandbox = this.deps.env.SANDBOX.getByName(this.deps.name())

    return sandbox.check()
  }

  /** Starts the engine CLI's own sign-in in the sandbox; the user finishes it at the link shown. */
  async startEngineLogin(input: EngineLoginInput): Promise<LoginPrompt> {
    const { engineId } = input

    if (engineId === "claude-code") throw new Error(CLAUDE_HOSTED_LOGIN_PAUSED)

    const revision = this.deps.codexLoginRevision()

    return this.deps.env.SANDBOX.getByName(this.deps.name()).startDeviceLogin(revision)
  }

  /** A paste-back sign-in (Claude): types the user's code into the waiting CLI and seals the result. */
  async submitEngineLogin(input: SubmitEngineLoginInput): Promise<EngineLoginStatus> {
    const { engineId, code } = input

    if (engineId === "claude-code") return { state: "failed", error: CLAUDE_HOSTED_LOGIN_PAUSED }

    const { status, loginFile } = await this.deps.env.SANDBOX.getByName(
      this.deps.name(),
    ).submitLoginCode(code)

    if (status.state === "done" && loginFile) {
      await this.deps.setApiKey({ provider: "codex-auth", key: loginFile })
    }

    return status
  }

  /** Acknowledges sandbox cleanup after the hub has durably accepted or refused this attempt. */
  async engineLoginStatus(input: EngineLoginInput): Promise<EngineLoginStatus> {
    const { engineId } = input

    if (engineId === "claude-code") return { state: "failed", error: CLAUDE_HOSTED_LOGIN_PAUSED }

    const sandbox = this.deps.env.SANDBOX.getByName(this.deps.name())
    const { status, attempt, loginFile } = await sandbox.collectDeviceLogin()

    if (!attempt) return status

    const decision = await this.deps.acceptCodexLogin(attempt, loginFile)

    if (decision === "pending") return status

    // Cleanup is not part of the receipt. Another credential change can land while the
    // sandbox is closing; do not delay the reply behind that separate RPC.
    const clean = async () => sandbox.finishLogin(attempt.id)

    this.deps.waitUntil(
      clean()
        .catch(() => clean())
        .catch(() => undefined),
    )

    if (decision === "done") return { state: "done" }

    return { state: "failed", error: "The sign-in expired or was replaced. Start again." }
  }

  /**
   * How much of each subscription CLI's plan is used (Claude Code, Codex), read with the user's
   * sealed sign-in in Vex. Kept for {@link PLAN_USAGE_TTL_MS}; engines without a sign-in are
   * `signed-out`. Vendor errors never throw: they come back as `error`.
   */
  async planUsage(): Promise<PlanUsage[]> {
    const readings = await this.readPlanUsage(PLAN_USAGE_TTL_MS)

    return this.currentPlanUsage(readings)
  }

  /** Plan usage, reusing a recent reading only for the same persisted login revision. */
  private readPlanUsage(maxAgeMs: number): Promise<PreparedPlanUsage[]> {
    const now = Date.now()

    return Promise.all(
      PLAN_ENGINES.map(async ({ engineId, provider, read }): Promise<PreparedPlanUsage> => {
        const revision = this.planCredentialVersion(provider)
        const cached = this.planUsageCache.get(provider)
        const attempted: PreparedPlanUsage = {
          engineId,
          provider,
          revision,
          checkedAt: now,
          usage: null,
        }

        if (cached?.revision === revision && now - cached.usage.checkedAt < maxAgeMs) {
          attempted.usage = cached.usage

          return attempted
        }

        const login = await this.deps.getApiKey(provider).catch(() => null)

        if (this.planCredentialVersion(provider) !== revision) return attempted

        if (!login || revision === null) {
          attempted.usage = emptyPlanUsage(engineId, "signed-out", now)

          return attempted
        }

        const vendor = this.deps.readVendorPlanUsage?.(provider, login, now) ?? read(login, now)
        const reading = await vendor.catch(() => emptyPlanUsage(engineId, "error", now))

        attempted.usage = {
          engineId,
          status: reading.status,
          plan: reading.plan,
          windows: reading.windows,
          lines: reading.lines,
          checkedAt: now,
        }

        return attempted
      }),
    )
  }

  private planCredentialVersion(provider: PlanProvider): string | null {
    const [row] = this.deps.sql<{
      revision: string
    }>`SELECT hex(iv) AS revision FROM api_keys WHERE provider = ${provider}`

    return row?.revision ?? null
  }

  /** A faster provider may change while the other still reads; validate both at the reply edge. */
  private currentPlanUsage(readings: readonly PreparedPlanUsage[]): PlanUsage[] {
    return readings.map(({ provider, engineId, revision, checkedAt, usage }) => {
      const current = this.planCredentialVersion(provider)
      const cached = this.planUsageCache.get(provider)

      if (!usage || current !== revision) {
        if (cached && cached.revision !== current) this.planUsageCache.delete(provider)

        return emptyPlanUsage(engineId, current === null ? "signed-out" : "error", checkedAt)
      }

      if (cached?.revision !== revision || cached.usage.checkedAt < usage.checkedAt) {
        this.planUsageCache.set(provider, { revision, usage })
      }

      return usage
    })
  }

  // ── Engine status and fallback ────────────────────────────────────────

  /**
   * Every engine as bots see it, over DO RPC: signed in or keyed, the subscription CLIs' plan
   * windows (a reading up to {@link BOT_PLAN_USAGE_TTL_MS} old), and the failures each is cooling
   * down from. Read by `engine_status` and each turn of a bot with fallbacks.
   */
  async engineStatus(): Promise<EngineStatus[]> {
    const now = Date.now()
    const readings = await this.readPlanUsage(BOT_PLAN_USAGE_TTL_MS)
    const usage = this.currentPlanUsage(readings)
    const failures = engineFailures(this.deps.storage, now)

    const keys = new Set(
      this.deps.sql<{ provider: ApiKeyProvider }>`SELECT provider FROM api_keys`.map(
        (row) => row.provider,
      ),
    )

    const custom = this.deps.customProvider()

    return ENGINES.map((engine) => ({
      engineId: engine.id,
      label: engine.label.split(" (")[0] ?? engine.label,
      kind: engine.kind,
      signedIn:
        engine.keyProvider === null
          ? true
          : engine.keyProvider === CUSTOM_ENGINE_ID
            ? custom !== null
            : keys.has(engine.keyProvider),
      plan: usage.find((reading) => reading.engineId === engine.id) ?? null,
      failures: failures.filter((failure) => failure.engineId === engine.id),
    }))
  }

  /** A BotAgent's turn failed on an engine: every bot skips it until the failure's `until`. */
  noteEngineFailure(input: NoteEngineFailureInput): void {
    const failure = input

    noteEngineFailure(this.deps.storage, failure)
  }

  /** A BotAgent's turn got through on an engine: its failures no longer count. */
  clearEngineFailures(input: ClearEngineFailuresInput): void {
    const { engineId } = input

    clearEngineFailures(this.deps.storage, engineId)
  }
  /** CLI models as the picker lists them. "Default" stays first. */
  private static cliModelInfo(listed: readonly AcpModel[]): ModelInfo[] {
    return [
      { id: "default", label: "Default" },
      // The CLI's own "default" entry (and its effort variants) would repeat the first row.
      ...listed.flatMap((model) =>
        model.id !== "default" && !model.id.startsWith("default[")
          ? [{ id: model.id, label: model.name }]
          : [],
      ),
    ]
  }

  /** Asks the provider (or the CLI, in the sandbox) for an engine's models right now. Slow. */
  private async fetchModels(
    engine: EngineProfile,
    version: string | null,
  ): Promise<ModelInfo[] | null> {
    if (engine.kind === "cli") {
      const cli = RunnerEngine.safeParse(engine.id)

      if (!cli.success) throw new Error(`No sandbox login for engine ${engine.id}`)

      // A cloud sign-in lists through the sandbox; without one, ask an online runner's CLI.
      // Discovery already checks the revision and owns its own bounded retry.
      const credentials = await this.openCliCredentials(cli.data).catch(() => null)

      if (this.modelCredentialVersion(engine) !== version) return null

      const hasLogin =
        credentials !== null && Object.values(credentials).some((value) => Boolean(value))

      const runners = this.deps.env.RUNNER_HUB.getByName(this.deps.name())
      const runnerId = hasLogin ? null : await runners.onlineRunnerFor(cli.data)

      if (runnerId) {
        if (this.modelCredentialVersion(engine) !== version) return null

        const listed = await runners.listModels(runnerId, cli.data)

        return HubEngines.cliModelInfo(listed)
      }

      const currentCredentials = await this.openCliCredentials(cli.data)

      if (this.modelCredentialVersion(engine) !== version) return null

      const listed = await this.deps.env.SANDBOX.getByName(this.deps.name()).listModels(
        engine.id,
        currentCredentials,
      )

      return HubEngines.cliModelInfo(listed)
    }

    if (engine.keyProvider === CUSTOM_ENGINE_ID) {
      const custom = await this.deps.customCredential()

      if (!custom) return null

      // Discovery is optional: the model the user chose when saving is offered either way.
      const listed = await listModels(
        engine,
        { ai: this.deps.env.AI },
        custom.apiKey,
        custom.baseUrl,
      ).catch((): ModelInfo[] => [])

      return listed.some((model) => model.id === custom.model)
        ? listed
        : [{ id: custom.model, label: custom.model }, ...listed]
    }

    if (engine.keyProvider === "cloudflare-gateway") {
      const stored = await this.deps.getApiKey(engine.keyProvider)

      if (!stored) return null

      const { model } = CloudflareGatewayCredential.parse(JSON.parse(stored))

      return [{ id: model, label: model }]
    }

    const preset = presetFor(engine.keyProvider)
    const apiKey =
      preset && !presetModelsArePublic(preset) ? await this.deps.getApiKey(preset.id) : null

    return listModels(engine, { ai: this.deps.env.AI }, apiKey)
  }

  private cliCredentialVersion(engineId: RunnerEngine): string {
    const { hosted, fallback } = CLI_CREDENTIAL_PROVIDERS[engineId]
    const [row] = this.deps.sql<{ hosted: string | null; fallback: string | null }>`
      SELECT (SELECT hex(iv) FROM api_keys WHERE provider = ${hosted}) AS hosted,
             (SELECT hex(iv) FROM api_keys WHERE provider = ${fallback}) AS fallback`

    // Each hex revision has no colon, and an absent key occupies its own slot.
    return `${row?.hosted ?? "-"}:${row?.fallback ?? "-"}`
  }

  /** A sealed row's random IV changes when its credential or settings are replaced. */
  private modelCredentialVersion(engine: EngineProfile): string | null {
    if (engine.kind === "cli") {
      const cli = RunnerEngine.safeParse(engine.id)

      return cli.success ? this.cliCredentialVersion(cli.data) : null
    }

    if (engine.keyProvider === CUSTOM_ENGINE_ID) {
      const [row] = this.deps.sql<{
        revision: string
      }>`SELECT hex(iv) AS revision FROM custom_provider WHERE id = 1`

      return row?.revision ?? null
    }

    if (engine.kind !== "api" || !engine.keyProvider) return null

    const [row] = this.deps.sql<{
      revision: string
    }>`SELECT hex(iv) AS revision FROM api_keys WHERE provider = ${engine.keyProvider}`

    return row?.revision ?? null
  }

  private async fetchAndStoreModels(engine: EngineProfile): Promise<VersionedModelList | null> {
    const version = this.modelCredentialVersion(engine)
    const models = await this.fetchModels(engine, version)

    if (this.modelCredentialVersion(engine) !== version) return null

    if (models && models.length > 0) this.saveModels(engine.id, models)

    return { version, models: models ?? [] }
  }

  private saveModels(engineId: string, models: readonly ModelInfo[]): void {
    this.deps.sql`INSERT INTO model_lists (engine_id, models, fetched_at)
      VALUES (${engineId}, ${JSON.stringify(models)}, ${Date.now()})
      ON CONFLICT (engine_id) DO UPDATE SET models = excluded.models, fetched_at = excluded.fetched_at`
  }

  /** Refreshes one engine's list in the background; failures keep the old list. */
  refreshModels(engine: EngineProfile): void {
    if (this.refreshing.has(engine.id)) return

    this.refreshing.add(engine.id)
    this.deps.waitUntil(
      this.fetchAndStoreModels(engine)
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => this.refreshing.delete(engine.id)),
    )
  }

  /**
   * A CLI turn opened a session, which lists the models for free: keep them. DO RPC for this
   * user's BotAgents.
   */
  noteCliModels(engineId: string, listed: AcpModel[]): void {
    if (listed.length > 0) this.saveModels(engineId, HubEngines.cliModelInfo(listed))
  }

  /** A CLI engine's login, opened for one sandbox call. DO RPC for this user's BotAgents only. */
  async credentialsFor(engineId: string): Promise<AcpCredentials> {
    const cli = RunnerEngine.safeParse(engineId)

    if (!cli.success) throw new Error(`No sandbox login for engine ${engineId}`)

    for (let attempt = 0; attempt < 2; attempt++) {
      const version = this.cliCredentialVersion(cli.data)
      const credentials = await this.openCliCredentials(cli.data).catch((cause: unknown) => {
        if (this.cliCredentialVersion(cli.data) === version) throw cause

        return null
      })

      if (credentials && this.cliCredentialVersion(cli.data) === version) return credentials
    }

    throw new Error("The sandbox login changed while it was opening. Try again.")
  }

  private async openCliCredentials(engineId: RunnerEngine): Promise<AcpCredentials> {
    const { hosted, fallback } = CLI_CREDENTIAL_PROVIDERS[engineId]
    const login = await this.deps.getApiKey(hosted)
    const apiKey = login ? null : await this.deps.getApiKey(fallback)

    return engineId === "codex"
      ? { codexAuth: login, openaiKey: apiKey }
      : { claudeAuth: login, anthropicKey: apiKey }
  }

  /** `models` with models.dev facts for `engineId` attached; unchanged when models.dev is out of reach. */
  private async attachFacts(engineId: string, models: readonly ModelInfo[]): Promise<ModelInfo[]> {
    const table = await (this.deps.loadModelFacts ?? loadModelsDev)()

    return table ? withFacts(table, engineId, models) : [...models]
  }

  /**
   * models.dev facts for one model on one engine (context, inputs, price on that engine), or null
   * when models.dev does not know it. For the chat page's attach button and context ring.
   */
  async modelFacts(input: ModelFactsInput): Promise<ModelFacts | null> {
    const { engineId, model } = input
    const table = await loadModelsDev()

    return table ? modelFacts(table, engineId, model) : null
  }

  /** The models an engine offers, for the bot's model picker, with models.dev facts per model. */
  async listModels(input: ListModelsInput): Promise<ModelInfo[]> {
    const { engineId } = input
    const engine = engineById(engineId)

    if (!engine) throw new Error(`Unknown engine: ${engineId}`)

    const list = await this.storedModels(engine)

    if (!list) return []

    // The picker offers what a bot can run a turn on; the stored row keeps every model and its
    // flag, so the turn gate can still answer for one the picker no longer shows.
    const models = await this.attachFacts(
      engineId,
      engine.keyProvider === null ? toolCallingModels(list.models) : list.models,
    )

    return this.modelCredentialVersion(engine) === list.version ? models : []
  }

  /**
   * Whether a bot's Workers AI model can run a chat, read from the stored catalog row: the model
   * answers true or false only when that row is fresh and names it, so a model the row omits, and
   * a row that is missing, stale or unreadable, answer null (unknown) and let the turn run. The
   * stale case also schedules a refresh, so the next turn has a fresh answer.
   */
  async workersModelSupported(input: WorkersModelInput): Promise<boolean | null> {
    const engine = engineById("workers-ai")

    if (!engine) return null

    try {
      const [row] = this.deps.sql<{ models: string; fetched_at: number }>`
        SELECT models, fetched_at FROM model_lists WHERE engine_id = ${engine.id}`

      if (!row || Date.now() - row.fetched_at > MODEL_LIST_TTL_MS) {
        this.refreshModels(engine)

        return null
      }

      const found = ModelInfo.array()
        .parse(JSON.parse(row.models))
        .find((entry) => entry.id === input.model)

      return found?.toolCalling ?? null
    } catch {
      return null
    }
  }

  /** An engine's list: the stored copy at once, a stale one refreshed behind the reply. */
  private async storedModels(engine: EngineProfile): Promise<VersionedModelList | null> {
    const [row] = this.deps.sql<{ models: string; fetched_at: number }>`
      SELECT models, fetched_at FROM model_lists WHERE engine_id = ${engine.id}`

    // Stale-while-revalidate: a saved list comes back at once; an old one is refreshed behind it.
    if (row) {
      const version = this.modelCredentialVersion(engine)
      const models = ModelInfo.array().parse(JSON.parse(row.models))
      const age = Date.now() - row.fetched_at

      // A list with nothing but "Default" is usually a CLI that was not ready: retry it soon.
      const thin = models.length <= 1 && age > 60_000

      if (age > MODEL_LIST_TTL_MS || thin) this.refreshModels(engine)

      return { version, models }
    }

    const list = await this.fetchAndStoreModels(engine)

    if (list !== null || !engine.keyProvider) return list

    // A replacement may have won while discovery was in flight. Read the current connection once.
    return this.fetchAndStoreModels(engine)
  }
}
