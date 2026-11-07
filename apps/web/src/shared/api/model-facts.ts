import type { ModelFacts } from "@kriyabot/protocol/hub-socket"
import { useEffect, useState } from "react"

import { useHub } from "./hub"

/**
 * models.dev facts for a bot's engine and model (context window, inputs, price on that engine).
 * Null while loading, and when models.dev does not know the model: callers keep their old rules.
 */
export function useModelFacts(engineId: string, model: string): ModelFacts | null {
  const { modelFacts } = useHub().actions
  const key = `${engineId} ${model}`
  const [loaded, setLoaded] = useState<{ key: string; facts: ModelFacts | null } | null>(null)

  useEffect(() => {
    let live = true

    void (async () => {
      const facts = await modelFacts(engineId, model).catch(() => null)

      if (live) setLoaded({ key, facts })
    })()

    return () => {
      live = false
    }
  }, [modelFacts, engineId, model, key])

  // A result for the previous model never shows against the new one.
  return loaded?.key === key ? loaded.facts : null
}
