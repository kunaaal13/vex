import { queryOptions } from "@tanstack/react-query"

import { api, readJson } from "@/shared/api/api-client"
import { hubKeys } from "@/shared/api/hub-keys"

const github = api.v1.projects[":projectId"].github

/** Reads the selected repository and its recent automation runs. */
function readProjectGithub(projectId: number, signal: AbortSignal) {
  return readJson(github.$get({ param: { projectId: String(projectId) } }, { init: { signal } }))
}

/** The row shown for a pull request automation run. */
export type ProjectGithubRun = Awaited<ReturnType<typeof readProjectGithub>>["runs"][number]

/** A workflow run observed in the connected GitHub repository. */
export type ProjectGithubCiRun = Awaited<ReturnType<typeof readProjectGithub>>["ciRuns"][number]

/** Refreshes in the foreground while a visible run is in flight. */
export function projectGithubQuery(userId: string, projectId: number) {
  return queryOptions({
    queryKey: [...hubKeys.account(userId), "projectGithub", projectId] as const,
    queryFn: ({ signal }) => readProjectGithub(projectId, signal),
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) => {
      const inFlight = state.data?.runs.some(
        (run) => run.status === "queued" || run.status === "running",
      )
      const ciInFlight = state.data?.ciRuns.some((run) => run.status !== "completed")

      return inFlight || ciInFlight ? 10_000 : false
    },
  })
}

/** Opens the GitHub App installation flow for this repository. */
export function connectProjectGithub(projectId: number, repository: string) {
  return readJson(github.$post({ param: { projectId: String(projectId) }, json: { repository } }))
}

/** Stops new runs from GitHub for this project. */
export function disconnectProjectGithub(projectId: number) {
  return readJson(github.$delete({ param: { projectId: String(projectId) } }))
}
