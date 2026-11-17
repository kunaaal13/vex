import type { ApiKeyProvider } from "@vex/core/protocol/hub-socket"

/** Engines as data. Phase 3 moves these rows into UserHub's `engine_profiles` table. */
export interface EngineProfile {
  id: string
  kind: "api" | "cli"
  protocol: "ai-sdk" | "acp"
  label: string
  /** Who runs the model, for messages: "Anthropic", "Workers AI". */
  vendor: string
  /** Whose API key the engine needs; null runs on the account's Workers AI. */
  keyProvider: Exclude<ApiKeyProvider, "typesafe"> | null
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

export const ENGINES: readonly EngineProfile[] = [
  WORKERS_AI,
  {
    id: "anthropic",
    kind: "api",
    protocol: "ai-sdk",
    label: "Anthropic (your key)",
    vendor: "Anthropic",
    keyProvider: "anthropic",
    defaultModel: "claude-sonnet-5-5",
  },
  {
    id: "openai",
    kind: "api",
    protocol: "ai-sdk",
    label: "OpenAI (your key)",
    vendor: "OpenAI",
    keyProvider: "openai",
    defaultModel: "gpt-5.5",
  },
  {
    id: "google",
    kind: "api",
    protocol: "ai-sdk",
    label: "Google AI (your key)",
    vendor: "Google AI",
    keyProvider: "google",
    defaultModel: "gemini-2.5-flash",
  },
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
  {
    id: "openrouter",
    kind: "api",
    protocol: "ai-sdk",
    label: "OpenRouter (your key)",
    vendor: "OpenRouter",
    keyProvider: "openrouter",
    defaultModel: "openrouter/auto",
  },
]

export const DEFAULT_ENGINE = WORKERS_AI

export function engineById(id: string): EngineProfile | undefined {
  return ENGINES.find((engine) => engine.id === id)
}
