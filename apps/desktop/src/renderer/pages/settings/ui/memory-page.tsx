import { useQuery, useQueryClient } from "@tanstack/react-query"
import { errorMessage } from "@vex/core/utils/errors"

import { MemoryHistory } from "@/features/memory-history"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { type UserMemory, writeUserMemory } from "@/shared/api/user-memory"
import { PageHeader } from "@/shared/ui/page-header"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"

import { MemoryEditor, type MemorySave } from "./memory-editor"

/** USER.md: shared server snapshot loads before mounting its draft-owning editor. */
export function MemoryPage() {
  const { userId, actions } = useHubActions()
  const queryClient = useQueryClient()
  const query = hubQueries.userMemory(userId)
  const memory = useQuery(query)

  const publish = (saved: UserMemory) => queryClient.setQueryData(query.queryKey, saved)

  return (
    <>
      <PageHeader
        title="Memory"
        description="What every bot knows about you. Bots add to it when you tell them to."
      />
      {memory.data ? (
        <MemoryEditor
          latest={memory.data}
          write={writeUserMemory}
          publish={publish}
          history={
            <MemoryHistory
              queryKey={[...hubKeys.resource(userId, "userMemory"), "history"]}
              load={actions.userMemoryHistory}
              restore={actions.restoreUserMemory}
              onRestored={() => void queryClient.invalidateQueries({ queryKey: query.queryKey })}
              variant="ghost"
              size="sm"
            />
          }
        />
      ) : null}
      {!memory.data && memory.isError ? (
        <ErrorState
          message="Couldn't load memory."
          onRetry={() => void memory.refetch()}
          retrying={memory.isFetching}
        />
      ) : null}
      {!memory.data && !memory.isError ? <LoadingState>Loading memory…</LoadingState> : null}
    </>
  )
}
