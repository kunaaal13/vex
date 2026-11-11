import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"

import { MemoryHistory } from "@/features/memory-history"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { type UserMemory, writeUserMemory } from "@/shared/api/user-memory.functions"
import { Delayed } from "@/shared/ui/delayed"

import { MemoryEditor, type MemorySave } from "./memory-editor"
import { SettingsHeader } from "./settings-layout"

/** USER.md: shared server snapshot loads before mounting its draft-owning editor. */
export function MemoryPage() {
  const { userId, actions } = useHubActions()
  const queryClient = useQueryClient()
  const query = hubQueries.userMemory(userId)
  const memory = useQuery(query)

  const write = (input: MemorySave) => writeUserMemory({ data: { userId, ...input } })
  const publish = (saved: UserMemory) => queryClient.setQueryData(query.queryKey, saved)

  return (
    <>
      <SettingsHeader
        title="Memory"
        description="What every bot knows about you. It goes into each bot's instructions; bots can add to it too, after asking."
      />
      {memory.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(memory.error, "Could not load memory. Try again.")}
        </p>
      ) : null}
      {memory.data ? (
        <div className="grid gap-3">
          <MemoryEditor latest={memory.data} write={write} publish={publish} />
          <div>
            <MemoryHistory
              queryKey={[...hubKeys.resource(userId, "userMemory"), "history"]}
              load={actions.userMemoryHistory}
              restore={actions.restoreUserMemory}
              onRestored={() => void queryClient.invalidateQueries({ queryKey: query.queryKey })}
            />
          </div>
        </div>
      ) : (
        <Delayed>
          <p className="text-sm text-muted-foreground">Loading…</p>
        </Delayed>
      )}
    </>
  )
}
