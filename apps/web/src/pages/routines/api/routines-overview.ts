import { queryOptions } from "@tanstack/react-query"

import { api, readJson } from "@/shared/api/api-client"
import { hubKeys } from "@/shared/api/hub-keys"

/** How often the overview refreshes while the tab is visible and some routine exists. */
export const OVERVIEW_REFRESH_MS = 30_000

/** Every bot's routines in one query, polled only while there is something to watch. */
export function routinesOverviewQuery(userId: string) {
  return queryOptions({
    queryKey: [...hubKeys.account(userId), "routinesOverview"] as const,
    queryFn: ({ signal }) => readJson(api.v1.routines.$get({}, { init: { signal } })),
    refetchInterval: (query) => {
      const any = query.state.data?.some((bot) => (bot.routines?.length ?? 0) > 0) ?? false

      return any ? OVERVIEW_REFRESH_MS : false
    },
    refetchIntervalInBackground: false,
  })
}
