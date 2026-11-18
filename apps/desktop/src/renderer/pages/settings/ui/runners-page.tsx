import { useQuery } from "@tanstack/react-query"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useDesktopRunner } from "@/shared/hooks/use-desktop-runner"
import { apiOrigin } from "@/shared/lib/desktop"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Check, Copy, Laptop, Loader2, Plus } from "@/shared/ui/icons"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

import { SettingsHeader } from "./settings-layout"
import { ThisComputerCard } from "./this-computer-card"

const ENGINE_LABEL: Record<RunnerSummary["engines"][number], string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
}

/** An open pairing, and how many runners there were before it (so the dialog sees the new one). */
interface Pairing {
  pairToken: string
  expiresAt: number
  before: number
}

/** Runners: the user's own computers, running CLI engine turns with their own logins and files. */
export function RunnersPage() {
  const alert = useAlert()
  const { userId, actions } = useHubActions()
  const list = useQuery(hubQueries.runners(userId))
  const desktop = useDesktopRunner()

  const runners = list.data ?? null
  const thisComputerId = desktop.status?.runnerId ?? null

  const [pairing, setPairing] = useState<Pairing | null>(null)

  const pairingRequest = useActionMutation({
    loadingMessage: "Starting pairing…",
    successMessage: "Pairing ready",
    errorMessage: "Could not start pairing",
    mutationFn: actions.createRunnerPairing,
    onSuccess: (result) => setPairing({ ...result, before: runners?.length ?? 0 }),
  })

  const deletion = useActionMutation({
    mutationFn: async (runnerId: string) => {
      // This computer's own runner stops first, so the removal does not read as an outside one.
      if (runnerId === thisComputerId) await desktop.runner?.unpair()

      await actions.deleteRunner(runnerId)
    },
    loadingMessage: "Removing runner…",
    successMessage: "Runner removed",
    errorMessage: "Could not remove runner",
  })

  const failure = list.error
  const error = failure ? errorMessage(failure, "Could not update runners. Try again.") : null

  async function onDelete(runner: RunnerSummary) {
    const remove = await alert.confirm({
      title: `Remove ${runner.name}?`,
      description: "Its bots move back to the cloud sandbox.",
      destructive: true,
      confirmLabel: "Remove",
    })

    if (!remove) return

    deletion.mutate(runner.id)
  }

  return (
    <>
      <SettingsHeader
        title="Computers"
        description="Run bots using your computers' logins and files."
        action={
          <Button disabled={pairingRequest.isPending} onClick={() => pairingRequest.mutate()}>
            <Plus aria-hidden="true" /> Add computer
          </Button>
        }
      />
      <div className="grid gap-3">
        <ThisComputerCard runner={desktop.runner} status={desktop.status} />
        {runners === null && !error ? (
          <Delayed>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Delayed>
        ) : null}
        {runners?.length === 0 &&
        (!desktop.runner || !desktop.status || desktop.status.runnerId !== null) ? (
          <SettingsEmptyState>No computers connected.</SettingsEmptyState>
        ) : null}
        {runners && runners.length > 0 ? (
          <ul className="divide-y rounded-xl border">
            {runners.map((runner) => (
              <li key={runner.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <span className="flex min-w-0 items-center gap-3">
                  <Laptop className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{runner.name}</span>
                      {runner.id === thisComputerId ? (
                        <Badge variant="secondary">This computer</Badge>
                      ) : null}
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          runner.online ? "bg-success" : "bg-muted-foreground/40",
                        )}
                        aria-hidden="true"
                      />
                      <span className="text-xs text-muted-foreground">
                        {runner.online ? "Online" : "Offline"}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {runner.version ? `Version ${runner.version} · ` : null}
                      {runner.lastSeenAt
                        ? `Last seen ${new Date(runner.lastSeenAt).toLocaleString()}`
                        : "Never connected"}
                    </span>
                    {runner.outdated ? (
                      <span className="text-xs text-warning">
                        Update this runner to run turns: in the Vex folder on that computer, run git
                        pull && bun install, then restart it.
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {runner.outdated ? <Badge variant="secondary">Update needed</Badge> : null}
                  {runner.engines.map((engine) => (
                    <Badge key={engine} variant="secondary">
                      {ENGINE_LABEL[engine]}
                    </Badge>
                  ))}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={deletion.isPending}
                    onClick={() => void onDelete(runner)}
                  >
                    Remove
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p className="text-md text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <PairDialog
        pairing={pairing}
        paired={runners?.length ?? 0}
        onClose={() => {
          setPairing(null)
        }}
      />
    </>
  )
}

/** The two commands that pair and start a runner, with the one-time token filled in. */
function PairDialog({
  pairing,
  paired,
  onClose,
}: {
  pairing: Pairing | null
  paired: number
  onClose: () => void
}) {
  const [copied, setCopied] = useState<string | null>(null)

  const pairCommand = pairing ? `bun run runner pair ${pairing.pairToken} --url ${apiOrigin()}` : ""

  const commands = [pairCommand, "bun run runner"]

  async function onCopy(command: string) {
    await navigator.clipboard.writeText(command)
    setCopied(command)
  }

  return (
    <Dialog
      open={pairing !== null}
      onOpenChange={(next) => {
        if (!next) {
          setCopied(null)
          onClose()
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a computer</DialogTitle>
          <DialogDescription>
            In a terminal at the Vex repo on the computer to add, run these. The token works once,
            for 10 minutes. The runner uses that computer&apos;s Codex and Claude logins.
          </DialogDescription>
        </DialogHeader>
        <ol className="grid gap-3">
          {commands.map((command, index) => (
            <li key={command} className="grid gap-1.5">
              <span className="text-xs text-muted-foreground">
                {index === 0
                  ? "1. Pair"
                  : "2. Start (keep it running, or use bun run runner install to start it at login)"}
              </span>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded-md border bg-chat-code-surface px-3 py-2 text-xs break-all">
                  {command}
                </code>
                <IconTooltip label="Copy command">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Copy command"
                    onClick={() => void onCopy(command)}
                  >
                    {copied === command ? (
                      <Check aria-hidden="true" />
                    ) : (
                      <Copy aria-hidden="true" />
                    )}
                  </Button>
                </IconTooltip>
              </div>
            </li>
          ))}
        </ol>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {pairing && paired > pairing.before ? (
            <>
              <Check className="size-3.5 text-success" aria-hidden="true" /> Paired. Close this and
              start it.
            </>
          ) : (
            <>
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Waiting for the
              runner to pair…
            </>
          )}
        </p>
      </DialogContent>
    </Dialog>
  )
}
