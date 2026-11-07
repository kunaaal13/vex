import { ENGINES, type EngineProfile } from "@kriyabot/engines/catalog"

import type { ModelPickerEngine } from "@/shared/ui/model-picker"

/** Names the catalog's label would not shorten to on its own. */
const SHORT_NAMES: Partial<Record<string, string>> = { google: "Gemini" }

/** `"Codex (your ChatGPT plan or OpenAI key)"` → `"Codex"`, the name a tab has room for. */
function engineName(engine: EngineProfile): string {
  return SHORT_NAMES[engine.id] ?? engine.label.replace(/\s*\(.*\)$/, "")
}

/** The billing note the catalog keeps in brackets, as one line under the engine list. */
function engineHint(engine: EngineProfile): string {
  const note = /\(([^)]+)\)$/.exec(engine.label)?.[1]

  if (!note) return "Runs on your Cloudflare account. No key needed."

  if (note === "your key") return `Uses your ${engine.vendor} key.`

  return `Uses ${note}.`
}

/** Every engine as a model-picker entry: id, short name and billing hint. */
export const PICKER_ENGINES: ModelPickerEngine[] = ENGINES.map((engine) => ({
  id: engine.id,
  name: engineName(engine),
  hint: engineHint(engine),
}))
