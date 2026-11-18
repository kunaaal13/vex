import type { ProviderPreset } from "@vex/core/engines/presets"
import { PRESETS } from "@vex/core/engines/presets"
import { ApiKeyProvider } from "@vex/core/vault/key-schema"
import { z } from "zod"

/**
 * Engines as data. Every HTTP engine is derived from a provider preset, so its base URL comes from
 * `presets.ts` and never from a vendor catalog. Phase 3 moves these rows into UserHub's
 * `engine_profiles` table.
 */

/** Whose key an engine sends: a preset provider's, the user's own endpoint, or none. */
export const EngineKeyProvider = z.union([ApiKeyProvider, z.literal("custom")])

export type EngineKeyProvider = z.infer<typeof EngineKeyProvider>

/** The id of the user's own endpoint, stored beside their preset keys. */
export const CUSTOM_ENGINE_ID = "custom"

/**
 * One engine's key as its BotAgent reads it, with the URL it belongs to for the custom endpoint.
 * The two travel together so the key can only be sent to the address it was stored with.
 */
export interface EngineKey {
  apiKey: string
  baseUrl?: string
  cloudflareGatewayId?: string
  defaultModel?: string
}

export interface EngineProfile {
  id: string
  kind: "api" | "cli"
  protocol: "ai-sdk" | "acp"
  label: string
  /** Who runs the model, for messages: "Anthropic", "Workers AI". */
  vendor: string
  /** Whose API key the engine needs; null runs on the account's Workers AI. */
  keyProvider: EngineKeyProvider | null
  defaultModel: string
  /** ACP session mode to switch to after opening a session (CLI engines that offer one). */
  acpMode?: string
  /**
   * The mode on the user's own computer (local runner), where the CLI's OS sandbox works, when it
   * differs from `acpMode`.
   */
  runnerAcpMode?: string
  /** The mode for a read-only turn (a second opinion's guest), when the CLI has one. */
  readOnlyAcpMode?: string
}

export const WORKERS_AI: EngineProfile = {
  id: "workers-ai",
  kind: "api",
  protocol: "ai-sdk",
  label: "Workers AI",
  vendor: "Workers AI",
  keyProvider: null,
  defaultModel: "@cf/openai/gpt-oss-120b",
}

/** A preset's engine. The label keeps its bracket note, which the picker reads as the billing line. */
function presetEngine(preset: ProviderPreset): EngineProfile {
  return {
    id: preset.id,
    kind: "api",
    protocol: "ai-sdk",
    label: preset.local ? `${preset.label} (your machine, no key)` : `${preset.label} (your key)`,
    vendor: preset.vendor,
    keyProvider: preset.id,
    defaultModel: preset.defaultModel,
  }
}

/** The user's own endpoint. Its URL and key live in the vault, not in the catalog. */
export const CUSTOM_ENGINE: EngineProfile = {
  id: CUSTOM_ENGINE_ID,
  kind: "api",
  protocol: "ai-sdk",
  label: "Custom endpoint (your URL and key)",
  vendor: "Your endpoint",
  keyProvider: "custom",
  defaultModel: "",
}

const CLOUDFLARE_GATEWAY: EngineProfile = {
  id: "cloudflare-gateway",
  kind: "api",
  protocol: "ai-sdk",
  label: "Cloudflare AI Gateway (your key)",
  vendor: "Cloudflare",
  keyProvider: "cloudflare-gateway",
  defaultModel: "default",
}

const CLI_ENGINES: readonly EngineProfile[] = [
  {
    id: "codex",
    kind: "cli",
    protocol: "acp",
    label: "Codex (your ChatGPT plan or OpenAI key)",
    vendor: "Codex",
    keyProvider: "codex-auth",
    defaultModel: "default",
    // Read-only: every edit and network use asks first, so Codex's own changes reach our cards.
    // It needs Codex's OS sandbox (Seatbelt, bwrap), which works on the user's computer but not
    // in a local Docker sandbox; the cloud sandbox keeps Codex's default (Auto review) for now.
    runnerAcpMode: "read-only",
    readOnlyAcpMode: "read-only",
  },
  {
    id: "claude-code",
    kind: "cli",
    protocol: "acp",
    label: "Claude Code (your Claude plan or Anthropic key)",
    vendor: "Claude Code",
    keyProvider: "claude-auth",
    defaultModel: "default",
    // Manual: Claude asks before every change, so its own edits and commands reach our cards.
    acpMode: "default",
  },
]

/**
 * The engines a bot can pick. A loopback preset (Ollama, LM Studio) is left out: API engines run in
 * the Worker, which cannot reach the user's machine, so those rows wait for a runner-side path.
 */
export const ENGINES: readonly EngineProfile[] = [
  WORKERS_AI,
  ...PRESETS.filter((preset) => !preset.local).map(presetEngine),
  CLOUDFLARE_GATEWAY,
  CUSTOM_ENGINE,
  ...CLI_ENGINES,
]

export const DEFAULT_ENGINE = WORKERS_AI

export function engineById(id: string): EngineProfile | undefined {
  return ENGINES.find((engine) => engine.id === id)
}

/**
 * The model a bot takes when it moves to `engine` without naming one. A custom endpoint's model is
 * the user's own, stored beside its URL, so the catalog cannot carry it.
 */
export function engineDefaultModel(engine: EngineProfile, customModel: string | null): string {
  return engine.keyProvider === CUSTOM_ENGINE_ID ? (customModel ?? "") : engine.defaultModel
}
