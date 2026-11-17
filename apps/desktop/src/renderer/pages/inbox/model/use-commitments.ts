import { useQuery } from "@tanstack/react-query"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"

/** The account's tracked commitments: open ones plus recently closed, kept fresh by broadcasts. */
export function useCommitments() {
  const { userId } = useHubActions()

  return useQuery(hubQueries.commitments(userId))
}
