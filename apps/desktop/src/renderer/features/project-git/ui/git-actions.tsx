import { useQuery } from "@tanstack/react-query"
import type { ChatProject, GitAction, GitResult, GitStatus } from "@vex/core/projects/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { type FormEvent, useState } from "react"

import { BranchChip } from "@/entities/project"
import { useBotAccount } from "@/shared/api/bot-connection"
import { useChatGit } from "@/shared/api/bot-git"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import {
  CloudUpload,
  ExternalLink,
  GitCommit,
  GitPullRequest,
  Loader2,
  RefreshCw,
} from "@/shared/ui/icons"
import { Textarea } from "@/shared/ui/textarea"
import { IconTooltip } from "@/shared/ui/tooltip"

/** What each action's toast says once it worked. */
const DONE: Record<Exclude<GitAction["kind"], "status">, string> = {
  commit: "Committed",
  push: "Pushed",
  pr: "Pull request ready",
  switch: "Switched branch",
}

/** "3 uncommitted · 2 to push": where the branch stands, in a few words. */
function standing(status: GitStatus): string {
  const parts = [
    status.files.length > 0 ? `${status.files.length} uncommitted` : "Nothing to commit",
  ]

  if (status.ahead > 0) parts.push(`${status.ahead} to push`)

  if (status.behind > 0) parts.push(`${status.behind} behind`)

  if (status.remote && !status.upstream) parts.push("not pushed yet")

  return parts.join(" · ")
}

/**
 * The Changes drawer's git bar for a project chat: its branch and state, Commit (with a message
 * the bot drafts and the user edits), Push, and Open PR when the runner has the GitHub CLI. Each
 * runs on the bot's runner in this chat's folder only. A project that is no git repository gets
 * none.
 */
export function GitActions({
  botId,
  threadId,
  chat,
}: {
  botId: number
  threadId: number
  chat: ChatProject
}) {
  const { userId } = useBotAccount()
  const projects = useQuery(hubQueries.projects(userId))

  const project = projects.data?.find((item) => item.id === chat.projectId)
  const git = chat.environment === "worktree" || Boolean(project?.defaultBranch)

  return git ? <GitBar botId={botId} threadId={threadId} /> : null
}

/** The bar itself, for a chat whose folder is a git repository. */
function GitBar({ botId, threadId }: { botId: number; threadId: number }) {
  const git = useChatGit(botId, threadId, true)

  const [message, setMessage] = useState<string | null>(null)
  const [prUrl, setPrUrl] = useState<string | null>(null)

  const status = git.status.data?.status ?? null
  const writing = message !== null

  const draft = useActionMutation({
    mutationFn: git.draftMessage,
    errorMessage: "Could not write a commit message",
    onSuccess: (text) => setMessage(text),
  })

  const action = useActionMutation({
    mutationFn: git.run,
    loadingMessage: "Working…",
    successMessage: (_: GitResult, variables: GitAction) =>
      variables.kind === "status" ? "Up to date" : DONE[variables.kind],
    // A commit names its subject; git's own words would only repeat the title.
    successDescription: (result: GitResult, variables: GitAction) =>
      variables.kind === "commit" ? (variables.message.split("\n")[0] ?? "") : result.output,
    errorMessage: "The git action failed",
    onSuccess: (result, variables) => {
      if (variables.kind === "commit") setMessage(null)

      if (result.url) setPrUrl(result.url)
    },
  })

  function onCommit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (message?.trim()) action.mutate({ kind: "commit", message: message.trim() })
  }

  if (git.status.error) {
    return (
      <div className="flex flex-wrap items-center gap-2 border-t border-border-light px-4 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 break-words">
          {errorMessage(git.status.error, "Could not read this chat's git state.")}
        </span>
        <Button variant="ghost" size="sm" onClick={() => void git.status.refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  const busy = action.isPending || draft.isPending

  return (
    <div className="grid gap-2 border-t border-border-light px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {status?.branch ? <BranchChip branch={status.branch} /> : null}
        <span className="min-w-0 flex-1 break-words">
          {status ? standing(status) : "Reading git…"}
        </span>
        {prUrl ? (
          <a
            href={prUrl}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-foreground underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground focus-visible:focus-ring"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
            Pull request
          </a>
        ) : null}
        <IconTooltip label="Refresh">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Refresh git state"
            disabled={git.status.isFetching}
            onClick={() => void git.status.refetch()}
          >
            <RefreshCw aria-hidden="true" />
          </Button>
        </IconTooltip>
        {writing ? null : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !status || status.files.length === 0}
              onClick={() => draft.mutate()}
            >
              {draft.isPending ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <GitCommit aria-hidden="true" />
              )}
              Commit…
            </Button>
            {status?.remote ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy || (status.ahead === 0 && status.upstream !== null)}
                onClick={() => action.mutate({ kind: "push" })}
              >
                <CloudUpload aria-hidden="true" />
                Push
              </Button>
            ) : null}
            {status?.remote && status.gh ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => action.mutate({ kind: "pr" })}
              >
                <GitPullRequest aria-hidden="true" />
                Open PR
              </Button>
            ) : null}
          </>
        )}
      </div>
      {writing ? (
        <form className="grid gap-2" onSubmit={onCommit}>
          <Textarea
            aria-label="Commit message"
            value={message}
            maxLength={5000}
            className="max-h-48 font-mono text-xs"
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMessage(null)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy || !message.trim()}>
              <GitCommit aria-hidden="true" />
              Commit {status?.files.length ?? 0} {status?.files.length === 1 ? "file" : "files"}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  )
}
