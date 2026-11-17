import { useQueries } from "@tanstack/react-query"
import { groupModels, type ModelGroup } from "@vex/core/engines/model-groups"
import type { ModelInfo } from "@vex/core/engines/models-schema"
import { errorMessage } from "@vex/core/shared/errors"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"

/** A model catalog's rendering state, derived from the shared query rather than stored locally. */
export type ModelList =
  | { status: "loading" }
  | { status: "ready"; groups: ModelGroup[] }
  | { status: "failed"; message: string }

const LOADING: ModelList = { status: "loading" }

/** API engines that apply an effort level (`effortOptions`); Workers AI and the CLIs do not use facts. */
const API_EFFORT_ENGINES = new Set(["anthropic", "openai", "google", "openrouter"])

/** Stable selects, so a list re-groups only when its data changes. */
const groupWithEffort = (models: readonly ModelInfo[]) => groupModels(models, true)
const groupPlain = (models: readonly ModelInfo[]) => groupModels(models)

/** Shares account-scoped provider catalogs across pickers and retries failed reads on later mounts. */
export function useModelLists(engineIds: readonly string[]) {
  const { userId } = useHubActions()

  const ids = [...new Set(engineIds)]

  const lists = useQueries({
    queries: ids.map((id) => ({
      ...hubQueries.models(userId, id),
      select: API_EFFORT_ENGINES.has(id) ? groupWithEffort : groupPlain,
    })),
  })

  return (engineId: string): ModelList => {
    const list = lists[ids.indexOf(engineId)]

    if (list?.data) return { status: "ready", groups: list.data }

    if (list?.error)
      return { status: "failed", message: errorMessage(list.error, "Could not load models.") }

    return LOADING
  }
}
