import { groupModels, type ModelGroup } from "@kriyabot/engines/model-groups"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQueries } from "@tanstack/react-query"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"

/** A model catalog's rendering state, derived from the shared query rather than stored locally. */
export type ModelList =
  | { status: "loading" }
  | { status: "ready"; groups: ModelGroup[] }
  | { status: "failed"; message: string }

const LOADING: ModelList = { status: "loading" }

/** Shares account-scoped provider catalogs across pickers and retries failed reads on later mounts. */
export function useModelLists(engineIds: readonly string[]) {
  const { userId } = useHubActions()

  const ids = [...new Set(engineIds)]

  const lists = useQueries({
    queries: ids.map((id) => ({ ...hubQueries.models(userId, id), select: groupModels })),
  })

  return (engineId: string): ModelList => {
    const list = lists[ids.indexOf(engineId)]

    if (list?.data) return { status: "ready", groups: list.data }

    if (list?.error)
      return { status: "failed", message: errorMessage(list.error, "Could not load models.") }

    return LOADING
  }
}
