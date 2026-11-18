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
import { Check, Copy, Laptop, Plus } from "@/shared/ui/icons"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

import { SettingsHeader } from "./settings-layout"
import { ThisComputerCard } from "./this-computer-card"

const ENGINE_LABEL: Record<RunnerSummary["engines"][number], string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
}

/** An open pairing and the runner ids present when it started. */
interface Pairing {
  pairToken: string
  expiresAt: number
  before: string[] | null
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
    onSuccess: (result) =>
      setPairing({ ...result, before: runners?.map((runner) => runner.id) ?? null }),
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

  const before = pairing?.before ?? null
  const pairedOnline =
    before !== null && !!runners?.some((runner) => runner.online && !before.includes(runner.id))
  const failure = list.error
  const error = failure ? errorMessage(failure, "Could not update runners. Try again.") : null

  async function onDelete(runner: RunnerSummary) {
    const remove = await alert.confirm({
      title: `Remove ${runner.name}?`,
      description: "Its CLI bots need another computer to run.",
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
                        Install the latest runner on this computer, then restart it.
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
        online={pairedOnline}
        fromCheckout={desktop.runner !== null}
        onClose={() => {
          setPairing(null)
        }}
      />
    </>
  )
}

/** The installation command and the one-time code the computer asks for. */
function PairDialog({
  pairing,
  online,
  fromCheckout,
  onClose,
}: {
  pairing: Pairing | null
  online: boolean
  fromCheckout: boolean
  onClose: () => void
}) {
  const [copied, setCopied] = useState<string | null>(null)

  const origin = new URL(apiOrigin()).origin.replaceAll("'", "'\\''")
  const install = fromCheckout
    ? `read -rs code && printf '%s\\n' "$code" | bun run runner pair --stdin --url '${origin}'`
    : `curl -fsS '${origin}/runner/install.sh' | bash -s -- '${origin}'`
  const steps = [{ label: fromCheckout ? "Pair in the Vex checkout" : "Install", value: install }]

  if (pairing) steps.push({ label: "Pairing code", value: pairing.pairToken })

  if (fromCheckout) steps.push({ label: "Start", value: "bun run runner" })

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
          <DialogTitle>{fromCheckout ? "Add a computer" : "Add a Linux computer"}</DialogTitle>
          <DialogDescription>
            {fromCheckout
              ? "Run the pair command, then paste the code and press Enter."
              : "Run the command on your Linux computer, then paste the code when asked. Use the account where you sign in to Codex or Claude."}
            {" The code expires in 10 minutes."}
            {fromCheckout ? null : (
              <>
                {" "}
                If you removed this computer from Vex, add <code>--pair</code> to the command.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <ol className="grid gap-3">
          {steps.map(({ label, value }) => (
            <li key={label} className="grid gap-1.5">
              <span className="text-xs text-muted-foreground">{label}</span>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded-md border bg-chat-code-surface px-3 py-2 text-xs break-all">
                  {value}
                </code>
                <IconTooltip
                  label={`Copy ${label === "Pairing code" ? "pairing code" : "command"}`}
                >
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={`Copy ${label === "Pairing code" ? "pairing code" : "command"}`}
                    onClick={() => void onCopy(value)}
                  >
                    {copied === value ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                  </Button>
                </IconTooltip>
              </div>
            </li>
          ))}
        </ol>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {online ? (
            <>
              <Check className="size-3.5 text-success" aria-hidden="true" /> Computer online.
            </>
          ) : (
            "Check this page for the computer’s status when setup finishes."
          )}
        </p>
      </DialogContent>
    </Dialog>
  )
}
