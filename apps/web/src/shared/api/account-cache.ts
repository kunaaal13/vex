import type { QueryClient } from "@tanstack/react-query"

import { discardDrafts } from "@/shared/lib/drafts"

import { hubKeys } from "./hub-keys"

/** Retires private queries and submission history when leaving an authenticated account. */
export function discardAccountCache(queryClient: QueryClient, userId: string) {
  discardDrafts(userId)

  const queryKey = hubKeys.account(userId)

  void queryClient.cancelQueries({ queryKey })
  queryClient.removeQueries({ queryKey })
  queryClient.getMutationCache().clear()
}
