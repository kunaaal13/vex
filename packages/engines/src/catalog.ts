/** Engines as data. Phase 3 moves these rows into UserHub's `engine_profiles` table. */
export interface EngineProfile {
  id: string
  kind: "api" | "cli"
  protocol: "ai-sdk" | "acp"
  label: string
  defaultModel: string
}

export const WORKERS_AI: EngineProfile = {
  id: "workers-ai",
  kind: "api",
  protocol: "ai-sdk",
  label: "Workers AI",
  defaultModel: "@cf/openai/gpt-oss-120b",
}

export const ENGINES: readonly EngineProfile[] = [WORKERS_AI]

export const DEFAULT_ENGINE = WORKERS_AI

export function engineById(id: string): EngineProfile | undefined {
  return ENGINES.find((engine) => engine.id === id)
}
