import { useRef, useState } from "react"

import { useAbortable } from "@/shared/hooks/use-abortable"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useTimeout } from "@/shared/hooks/use-timeout"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"

import { createCiJobToken, revokeCiJobToken, type ProjectNativeCi } from "../api/project-github"

const TOKEN_TIME = new Intl.DateTimeFormat(undefined, { timeStyle: "short" })

const RUN_ONCE = `(
  IFS= read -r -s -p 'Job token: ' token || exit
  printf '\\n' >&2
  printf '%s\\n' "$token" | vex ci --once --image '<digest>' --token-stdin
)`

type Job = ProjectNativeCi["runs"][number]
type Token = Awaited<ReturnType<typeof createCiJobToken>>

/** Issues a token into a private dialog or revokes a job's current token. */
export function CiJobToken({
  projectId,
  job,
  canIssue,
  onTokenChange,
}: {
  projectId: number
  job: Job
  canIssue: boolean
  onTokenChange: (expiresAt: number | null) => void
}) {
  const alert = useAlert()
  const requests = useAbortable()
  const revoke = useActionMutation({
    mutationFn: () => revokeCiJobToken(projectId, job.id),
    onSuccess: () => {
      closeToken()
      onTokenChange(null)
    },
    errorMessage: "Could not revoke the job token",
  })

  const [open, setOpen] = useState(false)
  const [token, setToken] = useState<(Token & { closeAfter: number }) | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [issueFailed, setIssueFailed] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const revokeRef = useRef<HTMLButtonElement>(null)

  const hasToken = job.credentialExpiresAt !== null
  const queued = job.status === "queued"

  useTimeout(closeToken, token?.closeAfter ?? null)

  function closeToken() {
    requests.abort()
    setToken(null)
    setIssuing(false)
    setIssueFailed(false)
    setOpen(false)
  }

  async function issueToken() {
    if (!queued || !canIssue || issuing || revoke.isPending) return

    const signal = requests.restart()

    setOpen(true)
    setIssuing(true)
    setIssueFailed(false)

    try {
      const result = await createCiJobToken(projectId, job.id, signal)

      if (signal.aborted) return

      setToken({ ...result, closeAfter: Math.max(0, result.expiresAt - Date.now()) })
      onTokenChange(result.expiresAt)
    } catch {
      if (!signal.aborted) setIssueFailed(true)
    } finally {
      if (!signal.aborted) setIssuing(false)
    }
  }

  function changeOpen(next: boolean) {
    if (next) void issueToken()
    else closeToken()
  }

  async function confirmRevoke() {
    const confirmed = await alert.confirm({
      title: "Revoke this job token?",
      description: "This cancels the CI run.",
      confirmLabel: "Revoke token",
      destructive: true,
    })

    if (confirmed) revoke.mutate()
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {queued ? (
        <DialogTrigger
          render={
            <Button
              ref={triggerRef}
              variant="outline"
              size="sm"
              disabled={!canIssue || issuing || revoke.isPending}
            />
          }
        >
          {hasToken ? "Replace job token" : "Create job token"}
        </DialogTrigger>
      ) : null}
      {hasToken ? (
        <Button
          ref={revokeRef}
          type="button"
          variant="outline"
          size="sm"
          disabled={revoke.isPending}
          onClick={() => void confirmRevoke()}
        >
          Revoke token
        </Button>
      ) : null}
      <DialogContent finalFocus={queued ? triggerRef : revokeRef}>
        <DialogHeader>
          <DialogTitle>Job token for pull request #{job.pullNumber}</DialogTitle>
          <DialogDescription>
            Run this in Bash on the dedicated Linux worker. Replace &lt;digest&gt; with your pinned
            image, then paste the token at the hidden prompt.
          </DialogDescription>
        </DialogHeader>
        <pre className="overflow-x-auto rounded-md border border-border bg-background p-2 text-xs">
          <code>{RUN_ONCE}</code>
        </pre>
        {issuing ? (
          <output className="text-xs text-muted-foreground">Creating token…</output>
        ) : null}
        {issueFailed ? (
          <p role="alert" className="text-xs text-destructive">
            Could not create the job token.
          </p>
        ) : null}
        {token ? (
          <div className="grid gap-2">
            <Input
              aria-label="Job token"
              className="ph-block ph-no-capture font-mono"
              readOnly
              value={token.token}
            />
            <p className="text-xs text-muted-foreground">
              Shown once. Expires at {TOKEN_TIME.format(token.expiresAt)}.
            </p>
          </div>
        ) : null}
        <DialogFooter>
          {issueFailed ? (
            <Button type="button" disabled={!canIssue || !queued} onClick={() => void issueToken()}>
              Try again
            </Button>
          ) : null}
          <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
