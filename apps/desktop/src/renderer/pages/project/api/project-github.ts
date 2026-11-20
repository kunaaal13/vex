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

/** The dedicated computer and recent native CI runs for this project. */
export type ProjectNativeCi = Awaited<ReturnType<typeof readProjectGithub>>["nativeCi"]

/** Refreshes visible runs and checks for recent native CI runner activity. */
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
      const nativeCiInFlight = state.data?.nativeCi?.runs.some(
        (run) => run.status === "queued" || run.status === "running",
      )

      if (inFlight || ciInFlight || nativeCiInFlight) return 10_000

      return state.data?.available && state.data.nativeCi?.runnerId ? 20_000 : false
    },
  })
}

/** Starts GitHub authorization or opens the app installation flow when requested. */
export function connectProjectGithub(projectId: number, repository: string, install: boolean) {
  return readJson(
    github.$post({ param: { projectId: String(projectId) }, json: { repository, install } }),
  )
}

/** Stops new runs from GitHub for this project. */
export function disconnectProjectGithub(projectId: number) {
  return readJson(github.$delete({ param: { projectId: String(projectId) } }))
}

/** Enables or disables native CI on the project's computer. */
export function setProjectNativeCi(projectId: number, enabled: boolean) {
  return readJson(github.ci.$patch({ param: { projectId: String(projectId) }, json: { enabled } }))
}

/** Issues a credential for a single queued job. Keep the result out of query and mutation caches. */
export function createCiJobToken(projectId: number, jobId: string, signal: AbortSignal) {
  return readJson(
    github.ci.jobs[":jobId"].credential.$post(
      { param: { projectId: String(projectId), jobId } },
      { init: { cache: "no-store", signal } },
    ),
  )
}

/** Revokes the active credential for this job. */
export function revokeCiJobToken(projectId: number, jobId: string) {
  return readJson(
    github.ci.jobs[":jobId"].credential.$delete({ param: { projectId: String(projectId), jobId } }),
  )
}
