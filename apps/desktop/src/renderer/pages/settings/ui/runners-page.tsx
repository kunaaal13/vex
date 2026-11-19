import { useQuery } from "@tanstack/react-query"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/shared/errors"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Check, Copy, Laptop, MoreHorizontal, Plus } from "@/shared/ui/icons"
import { SettingsEmptyState, SettingsList, SettingsStatus } from "@/shared/ui/settings-panel"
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

/** "Runs Claude Code and Codex", or what the row says instead when there is something to tell. */
function detailLine(runner: RunnerSummary): string {
  if (runner.outdated) return "Install the latest runner on it, then restart it."

  const names = runner.engines.map((engine) => ENGINE_LABEL[engine])
  const runs =
    names.length === 0
      ? "No engine set up on it yet"
      : names.length === 1
        ? `Runs ${names[0]}`
        : `Runs ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`

  if (runner.online) return runs

  return runner.lastSeenAt
    ? `${runs} · last seen ${new Date(runner.lastSeenAt).toLocaleString()}`
    : `${runs} · never connected`
}

/** Computers: the user's own machines, running CLI bots with their own logins and files. */
export function RunnersPage() {
  const alert = useAlert()
  const { userId, actions } = useHubActions()
  const list = useQuery(hubQueries.runners(userId))
  const desktop = useDesktopRunner()

  const runners = list.data ?? null
  const thisComputerId = desktop.status?.runnerId ?? null
  const thisComputer = thisComputerId !== null

  const [pairing, setPairing] = useState<Pairing | null>(null)

  const pairingRequest = useActionMutation({
    mutationFn: actions.createRunnerPairing,
    errorMessage: "Could not start pairing",
    onSuccess: (result) =>
      setPairing({ ...result, before: runners?.map((runner) => runner.id) ?? null }),
  })

  const deletion = useActionMutation({
    mutationFn: async (runnerId: string) => {
      // This computer's own runner stops first, so the removal does not read as an outside one.
      if (runnerId === thisComputerId) await desktop.runner?.unpair()

      await actions.deleteRunner(runnerId)
    },
    successMessage: "Computer removed",
    errorMessage: "Could not remove the computer",
  })

  const before = pairing?.before ?? null
  const pairedOnline =
    before !== null && !!runners?.some((runner) => runner.online && !before.includes(runner.id))
  const failure = list.error
  const error = failure ? errorMessage(failure, "Could not update your computers.") : null

  async function onDelete(runner: RunnerSummary) {
    const confirmed = await alert.confirm({
      title: `Remove ${runner.name}?`,
      description: "Bots set to run on it need another computer until you add it again.",
      destructive: true,
      confirmLabel: "Remove",
    })

    if (confirmed) deletion.mutate(runner.id)
  }

  const empty = runners?.length === 0 && !desktop.runner

  return (
    <>
      <SettingsHeader
        title="Computers"
        description="Where Claude Code and Codex bots run, with that computer's own logins and files."
        action={
          <Button
            variant={thisComputer ? "default" : "outline"}
            disabled={pairingRequest.isPending}
            onClick={() => pairingRequest.mutate()}
          >
            <Plus aria-hidden="true" />
            {pairingRequest.isPending ? "Starting…" : "Add computer"}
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
        {runners && runners.length > 0 ? (
          <SettingsList>
            {runners.map((runner) => (
              <li
                key={runner.id}
                className="flex min-h-14 items-center gap-3 p-4 text-md transition-colors hover:bg-hover"
              >
                <Laptop aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{runner.name}</span>
                    {runner.id === thisComputerId ? (
                      <Badge variant="secondary">This computer</Badge>
                    ) : null}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {detailLine(runner)}
                  </span>
                </span>
                <SettingsStatus tone={runner.online ? "success" : "muted"}>
                  {runner.online ? "Online" : "Offline"}
                </SettingsStatus>
                {runner.outdated ? (
                  <SettingsStatus tone="warning">Update needed</SettingsStatus>
                ) : null}
                <RunnerMenu
                  name={runner.name}
                  busy={deletion.isPending}
                  onRemove={() => void onDelete(runner)}
                />
              </li>
            ))}
          </SettingsList>
        ) : null}
        {empty ? (
          <SettingsEmptyState>
            No computers yet. Add one to run Claude Code and Codex turns on it.
          </SettingsEmptyState>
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

function RunnerMenu({
  name,
  busy,
  onRemove,
}: {
  name: string
  busy: boolean
  onRemove: () => void
}) {
  return (
    <DropdownMenu>
      <IconTooltip label="Computer actions">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label={`${name} actions`}
              disabled={busy}
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
            "This page shows the computer once it connects."
          )}
        </p>
      </DialogContent>
    </Dialog>
  )
}
