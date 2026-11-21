import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Project } from "@vex/core/projects/schema"
import { useId } from "react"
import { z } from "zod"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { desktopBridge } from "@/shared/lib/desktop"
import { useAlert } from "@/shared/ui/alert"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"
import { Textarea } from "@/shared/ui/textarea"

import {
  connectProjectGithub,
  disconnectProjectGithub,
  projectGithubQuery,
  setProjectNativeCi,
  type ProjectGithubCiRun,
  type ProjectGithubRun,
  type ProjectNativeCi,
} from "../api/project-github"
import { CiJobToken } from "./ci-job-token"

const GITHUB_ORIGIN = "https://github.com"
const INSTALL_PATH = /^\/apps\/[a-z0-9-]+\/installations\/new$/
const AUTHORIZE_PATH = "/login/oauth/authorize"
const ConnectState = z.uuid()
const AuthorizeQuery = z.strictObject({
  state: ConnectState,
  client_id: z.string().min(1).max(128),
  redirect_uri: z.url(),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
})
const RUN_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const RUN_LINK =
  "rounded-sm underline underline-offset-2 focus-visible:focus-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center"
const RUN_STATUS = {
  queued: "Queued",
  running: "Running",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
} satisfies Record<ProjectGithubRun["status"], string>

const CI_CONCLUSIONS = new Map([
  ["success", "Succeeded"],
  ["failure", "Failed"],
  ["cancelled", "Cancelled"],
  ["skipped", "Skipped"],
  ["neutral", "Neutral"],
  ["timed_out", "Timed out"],
  ["action_required", "Action required"],
  ["stale", "Stale"],
  ["startup_failure", "Failed to start"],
])

function githubConnectDestination(value: string, origin: string, install: boolean) {
  const url = URL.parse(value)

  if (url?.origin !== GITHUB_ORIGIN || url.username || url.password || url.hash) return null

  const params = url.searchParams

  if (install) {
    const valid =
      INSTALL_PATH.test(url.pathname) &&
      params.size === 1 &&
      ConnectState.safeParse(params.get("state")).success

    return valid ? url : null
  }

  if (url.pathname !== AUTHORIZE_PATH || params.size !== 5) return null

  const query = AuthorizeQuery.safeParse(Object.fromEntries(params))
  const callback = new URL("/api/github/callback", origin).href

  return query.success && query.data.redirect_uri === callback ? url : null
}

interface RepositoryConnection {
  repository: string
  install: boolean
}

function ConnectRepository({
  busy,
  onConnect,
}: {
  busy: boolean
  onConnect: (input: RepositoryConnection) => Promise<void>
}) {
  const form = useAppForm({
    defaultValues: { repository: "" },
    onSubmitMeta: { install: false },
    onSubmit: ({ value, meta }) =>
      onConnect({ repository: value.repository.trim(), install: meta.install }),
  })

  return (
    <form
      className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <form.AppField
        name="repository"
        validators={{
          onChange: ({ value }) =>
            /^[a-z\d-]+\/[a-z\d._-]+$/i.test(value.trim()) ? undefined : "Enter owner/name.",
        }}
      >
        {(field) => (
          <field.TextField
            label="Repository"
            placeholder="owner/name"
            readOnly={busy}
            maxLength={142}
            required
          />
        )}
      </form.AppField>
      <form.Subscribe selector={(state) => [state.canSubmit, state.isDefaultValue]}>
        {([canSubmit, empty]) => (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !canSubmit || empty}>
              {busy ? "Opening GitHub…" : "Connect GitHub"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy || !canSubmit || empty}
              onClick={() => void form.handleSubmit({ install: true }).catch(() => undefined)}
            >
              Install GitHub App
            </Button>
          </div>
        )}
      </form.Subscribe>
    </form>
  )
}

function RunDetails({
  status,
  timestamp,
  sha,
}: {
  status: string
  timestamp: number
  sha: string
}) {
  const date = new Date(timestamp)

  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{status}</span>
      <time dateTime={date.toISOString()}>{RUN_TIME.format(date)}</time>
      <code title={sha}>{sha.slice(0, 7)}</code>
    </span>
  )
}

function PullRequestRun({ run, repositoryUrl }: { run: ProjectGithubRun; repositoryUrl: string }) {
  return (
    <SettingsRow
      title={
        <a
          className={RUN_LINK}
          href={`${repositoryUrl}/pull/${run.pullNumber}`}
          target="_blank"
          rel="noreferrer"
        >
          Pull request #{run.pullNumber}
        </a>
      }
      description={run.summary}
      status={
        <RunDetails status={RUN_STATUS[run.status]} timestamp={run.createdAt} sha={run.headSha} />
      }
    />
  )
}

function ciStatus(run: ProjectGithubCiRun) {
  if (run.status === "queued") return "Queued"

  if (run.status === "in_progress") return "Running"

  return CI_CONCLUSIONS.get(run.conclusion ?? "") ?? "Completed"
}

function WorkflowRun({ run, repositoryUrl }: { run: ProjectGithubCiRun; repositoryUrl: string }) {
  return (
    <SettingsRow
      title={
        <a
          className={RUN_LINK}
          href={`${repositoryUrl}/actions/runs/${run.runId}`}
          target="_blank"
          rel="noreferrer"
        >
          {run.name}
        </a>
      }
      status={<RunDetails status={ciStatus(run)} timestamp={run.updatedAt} sha={run.headSha} />}
    />
  )
}

function NativeCiRun({
  run,
  repositoryUrl,
  projectId,
  canIssue,
  onTokenChange,
}: {
  run: ProjectNativeCi["runs"][number]
  repositoryUrl: string
  projectId: number
  canIssue: boolean
  onTokenChange: (expiresAt: number | null) => void
}) {
  const active = run.status === "queued" || run.status === "running"
  const status = run.status === "completed" && run.exitCode !== 0 ? "failed" : run.status

  return (
    <SettingsRow
      title={
        <a
          className={RUN_LINK}
          href={`${repositoryUrl}/pull/${run.pullNumber}`}
          target="_blank"
          rel="noreferrer"
        >
          Pull request #{run.pullNumber}
        </a>
      }
      description={run.exitCode === null ? undefined : `Exit code ${run.exitCode}`}
      status={
        <RunDetails status={RUN_STATUS[status]} timestamp={run.updatedAt} sha={run.headSha} />
      }
      control={
        active ? (
          <CiJobToken
            projectId={projectId}
            job={run}
            canIssue={canIssue}
            onTokenChange={onTokenChange}
          />
        ) : null
      }
    >
      {run.output ? (
        <details className="mt-2 text-sm">
          <summary className="w-fit cursor-pointer rounded-sm focus-visible:focus-ring pointer-coarse:min-h-11 pointer-coarse:content-center">
            View output
          </summary>
          <p className="my-2 text-xs text-muted-foreground">
            Output may contain sensitive information.
            {run.truncated ? " The log was truncated." : null}
          </p>
          <Textarea
            aria-label="Native CI output"
            className="max-h-60 font-mono text-xs"
            readOnly
            value={run.output}
          />
        </details>
      ) : null}
    </SettingsRow>
  )
}

function nativeCiLabel(enabled: boolean, seen: boolean, unavailable: boolean) {
  if (!enabled) return "Off"

  if (unavailable) return "Unavailable"

  return seen ? "Runner seen recently" : "Waiting for runner"
}

function NativeCiSettings({
  ci,
  projectId,
  repositoryUrl,
  busy,
  unavailableReason,
  setEnabled,
  onTokenChange,
}: {
  ci: ProjectNativeCi
  projectId: number
  repositoryUrl: string
  busy: boolean
  unavailableReason: string | null
  setEnabled: (enabled: boolean) => void
  onTokenChange: (jobId: string, expiresAt: number | null) => void
}) {
  const descriptionId = useId()

  const enabled = ci.runnerId !== null
  const unavailable = unavailableReason !== null
  const seen = enabled && !unavailable && ci.runnerSeen

  return (
    <SettingsSection title="Native CI" className="not-first:mt-0">
      <SettingsCard>
        <SettingsRow
          title="Run pull request checks"
          description={
            <span id={descriptionId}>
              {unavailableReason ?? (
                <>
                  Run <code>vex ci --image &lt;pinned-image&gt;</code> on the dedicated Linux worker
                  for this project.
                </>
              )}
            </span>
          }
          status={
            <output>
              <SettingsStatus tone={seen ? "success" : "muted"}>
                {nativeCiLabel(enabled, seen, unavailable)}
              </SettingsStatus>
            </output>
          }
          control={
            <Switch
              aria-label="Run native CI"
              aria-describedby={descriptionId}
              checked={enabled}
              disabled={busy || (!enabled && unavailable)}
              onCheckedChange={setEnabled}
            />
          }
        />
        {enabled && ci.runs.length === 0 ? <SettingsRow title="No native CI runs yet" /> : null}
        {ci.runs.map((run) => (
          <NativeCiRun
            key={run.id}
            run={run}
            repositoryUrl={repositoryUrl}
            projectId={projectId}
            canIssue={enabled && !unavailable && !busy}
            onTokenChange={(expiresAt) => onTokenChange(run.id, expiresAt)}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}

/** The selected GitHub repository and the pull request runs it started. */
export function ProjectGithubSettings({
  userId,
  project,
  connectionResult,
}: {
  userId: string
  project: Project
  connectionResult: "connected" | "failed" | undefined
}) {
  const alert = useAlert()
  const queryClient = useQueryClient()
  const query = projectGithubQuery(userId, project.id)
  const status = useQuery(query)

  const bridge = desktopBridge()
  const data = status.data
  const connection = data?.connection
  const repository = connection ? `${connection.owner}/${connection.name}` : null
  const repositoryUrl = connection
    ? `${GITHUB_ORIGIN}/${encodeURIComponent(connection.owner)}/${encodeURIComponent(connection.name)}`
    : null
  const canConnect = Boolean(data?.available && !connection && !project.archived)
  const connected = Boolean(data?.available && connection)
  const connectionStatus = connection ? "Connected" : "Not connected"

  const connect = useActionMutation({
    mutationFn: async ({ repository: selectedRepository, install }: RepositoryConnection) => {
      const result = await connectProjectGithub(project.id, selectedRepository, install)
      const destination = githubConnectDestination(result.url, window.location.origin, install)

      if (!destination) throw new Error("Vex did not receive a GitHub connection link.")

      window.location.assign(destination.href)
    },
    errorMessage: "Could not start the GitHub connection",
  })
  const disconnect = useActionMutation({
    mutationFn: () => disconnectProjectGithub(project.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true }),
    errorMessage: "Could not disconnect GitHub",
  })
  const nativeCi = useActionMutation({
    mutationFn: (enabled: boolean) => setProjectNativeCi(project.id, enabled),
    onSuccess: (result) => {
      queryClient.setQueryData(query.queryKey, (current) =>
        current
          ? {
              ...current,
              nativeCi: { ...current.nativeCi, runnerId: result.runnerId, runnerSeen: false },
            }
          : current,
      )

      return queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })
    },
    errorMessage: "Could not change native CI",
  })
  const openBrowser = useActionMutation({
    mutationFn: async () => {
      if (!bridge) return

      const destination = new URL(`/projects/${project.id}?tab=settings`, bridge.apiOrigin)
      const opened = await bridge.openExternal(destination.href)

      if (!opened) throw new Error("Open Vex in your browser to connect GitHub.")
    },
    errorMessage: "Could not open Vex in your browser",
  })

  async function confirmDisconnect() {
    const confirmed = await alert.confirm({
      title: "Disconnect GitHub?",
      description: "Vex will stop reviewing new pull requests and remove this run history.",
      confirmLabel: "Disconnect",
      destructive: true,
    })

    if (confirmed) disconnect.mutate()
  }

  function changeTokenExpiry(jobId: string, expiresAt: number | null) {
    queryClient.setQueryData(query.queryKey, (current) => {
      if (!current) return current

      const runs = current.nativeCi.runs.map((run) =>
        run.id === jobId ? { ...run, credentialExpiresAt: expiresAt } : run,
      )

      return { ...current, nativeCi: { ...current.nativeCi, runs } }
    })
    void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })
  }

  let nativeCiUnavailable: string | null = null

  if (project.archived) nativeCiUnavailable = "Restore this project to enable native CI."
  else if (!data?.available) nativeCiUnavailable = "GitHub automation is unavailable."
  else if (status.isRefetchError) nativeCiUnavailable = "Could not check the CI runner."

  const github = (
    <SettingsSection title="GitHub" className="not-first:mt-0">
      {connectionResult === "failed" ? (
        <p className="text-xs text-destructive" role="alert">
          GitHub did not connect. Sign in as a repository admin and use Install GitHub App to grant
          access if needed.
        </p>
      ) : null}
      {status.error ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-destructive" role="alert">
            Could not load the GitHub connection.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : null}
      {status.isPending ? (
        <Delayed>
          <output className="text-xs text-muted-foreground">Loading GitHub…</output>
        </Delayed>
      ) : null}
      {data ? (
        <SettingsCard>
          <SettingsRow
            title={repository ?? "Pull request automation"}
            logo={<ServiceLogo name="GitHub" />}
            description={
              connection ? (
                <span>
                  Default branch: <span className="break-all">{connection.defaultBranch}</span>
                </span>
              ) : undefined
            }
            status={
              <SettingsStatus tone={connected ? "success" : "muted"}>
                {data.available ? connectionStatus : "Unavailable"}
              </SettingsStatus>
            }
            control={
              connection ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disconnect.isPending || nativeCi.isPending}
                  onClick={() => void confirmDisconnect()}
                >
                  {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
                </Button>
              ) : null
            }
          >
            {project.archived && data.available && !connection ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Restore this project to connect GitHub.
              </p>
            ) : null}
            {canConnect && bridge ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openBrowser.mutate()}
                  disabled={openBrowser.isPending}
                >
                  Connect in browser
                </Button>
                <p className="text-xs text-muted-foreground">
                  Sign in to Vex in your browser to connect GitHub.
                </p>
              </div>
            ) : null}
            {canConnect && !bridge ? (
              <ConnectRepository busy={connect.isPending} onConnect={connect.mutateAsync} />
            ) : null}
          </SettingsRow>
          {connection ? (
            <SettingsRow
              title="Recent reviews"
              description={data.runs.length === 0 ? "No pull request runs yet." : undefined}
              control={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-disabled={status.isFetching}
                  className="aria-disabled:cursor-default aria-disabled:opacity-64"
                  onClick={() => {
                    if (!status.isFetching) void status.refetch()
                  }}
                >
                  Refresh
                </Button>
              }
            />
          ) : null}
          {repositoryUrl
            ? data.runs.map((run) => (
                <PullRequestRun key={run.id} run={run} repositoryUrl={repositoryUrl} />
              ))
            : null}
          {connection ? (
            <SettingsRow
              title="GitHub Actions"
              description={data.ciRuns.length === 0 ? "No workflow runs yet." : undefined}
            />
          ) : null}
          {repositoryUrl
            ? data.ciRuns.map((run) => (
                <WorkflowRun
                  key={`${run.runId}:${run.attempt}`}
                  run={run}
                  repositoryUrl={repositoryUrl}
                />
              ))
            : null}
        </SettingsCard>
      ) : null}
    </SettingsSection>
  )

  return (
    <>
      {github}
      {repositoryUrl && data?.nativeCi ? (
        <NativeCiSettings
          ci={data.nativeCi}
          projectId={project.id}
          repositoryUrl={repositoryUrl}
          busy={nativeCi.isPending || disconnect.isPending}
          unavailableReason={nativeCiUnavailable}
          setEnabled={nativeCi.mutate}
          onTokenChange={changeTokenExpiry}
        />
      ) : null}
    </>
  )
}
