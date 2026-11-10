import type { ModelFacts } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"

import { useHubActions } from "./hub"
import { hubQueries } from "./hub-queries"

/** Reads shared capability facts; unknown models and pending reads keep callers' fallback rules. */
export function useModelFacts(engineId: string, model: string): ModelFacts | null {
  const { userId } = useHubActions()

  const { data } = useQuery({
    ...hubQueries.modelFacts(userId, engineId, model),
    enabled: Boolean(engineId && model),
  })

  return data ?? null
}
