import { useQuery } from "@tanstack/react-query"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useDesktopRunner } from "@/shared/hooks/use-desktop-runner"
import { useNow } from "@/shared/hooks/use-now"
import { apiOrigin } from "@/shared/lib/desktop"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { IconButton } from "@/shared/ui/icon-button"
import {
  Check,
  Copy,
  Laptop,
  MoreHorizontal,
  PencilLine,
  Plus,
  Trash2,
  Unplug,
} from "@/shared/ui/icons"
import { PageHeader } from "@/shared/ui/page-header"
import { SettingsList, SettingsStatus } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { LASTING_TOAST, toast } from "@/shared/ui/toast"
import { IconTooltip } from "@/shared/ui/tooltip"

import { exactTime, timeAgo } from "../model/relative-time"
import { ThisComputerCard } from "./this-computer-card"

const ENGINE_LABEL: Record<RunnerSummary["engines"][number], string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
}

/** "Runs Claude Code and Codex", or what the row says instead when there is something to tell. */
function runsLine(runner: RunnerSummary): string {
  if (runner.outdated) return "Update Vex on it, then restart it."

  const names = runner.engines.map((engine) => ENGINE_LABEL[engine])

  return names.length === 0 ? "No engine set up on it yet" : `Runs ${names.join(" and ")}`
}

/**
 * A computer's detail line: what it runs and, while it is offline, when it was last seen, as a
 * relative time with the exact moment in the title.
 */
function RunnerDetail({ runner }: { runner: RunnerSummary }) {
  const now = useNow(60_000)
  const runs = runsLine(runner)

  if (runner.online || runner.outdated) return <>{runs}</>

  if (!runner.lastSeenAt) return <>{runs} · never connected</>

  return (
    <>
      {runs} ·{" "}
      <time
        dateTime={new Date(runner.lastSeenAt).toISOString()}
        title={exactTime(runner.lastSeenAt)}
      >
        last seen {timeAgo(runner.lastSeenAt, now)}
      </time>
    </>
  )
}

/** Computers: the user's own machines, running CLI bots with their own logins and files. */
export function RunnersPage() {
  const alert = useAlert()
  const { userId, actions } = useHubActions()
  const list = useQuery(hubQueries.runners(userId))
  const cloud = useQuery(hubQueries.managedComputer(userId))
  const desktop = useDesktopRunner()

  const runners = list.data ?? null
  const cloudState = cloud.data?.state ?? "unavailable"
  const cloudRunnerId = cloud.data && "runnerId" in cloud.data ? cloud.data.runnerId : null
  const cloudRunner = runners?.find((runner) => runner.id === cloudRunnerId)
  const pairedRunners = runners?.filter((runner) => runner.id !== cloudRunnerId)
  const thisComputerId = desktop.status?.runnerId ?? null
  const thisComputer = thisComputerId !== null

  const [pairing, setPairing] = useState<{ before: string[] } | null>(null)

  const renaming = useActionMutation({
    mutationFn: ({ runnerId, name }: { runnerId: string; name: string }) =>
      actions.renameRunner(runnerId, name),
    successMessage: "Computer renamed",
    errorMessage: "Could not rename the computer",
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

  const uninstalling = useActionMutation({
    mutationFn: (runnerId: string) => actions.uninstallRunner(runnerId),
    successMessage: (_data, runnerId) =>
      `Vex uninstalled from ${runners?.find((runner) => runner.id === runnerId)?.name ?? "the computer"}`,
    errorMessage: "Could not uninstall Vex from the computer",
  })
  const provisionCloud = useActionMutation({
    mutationFn: actions.provisionManagedComputer,
    loadingMessage: "Setting up your cloud computer…",
    successMessage: "Cloud computer ready",
    errorMessage: "Could not set up the cloud computer",
    onError: () => {
      void cloud.refetch()
    },
  })
  const removeCloud = useActionMutation({
    mutationFn: actions.removeManagedComputer,
    loadingMessage: "Removing your cloud computer…",
    successMessage: "Cloud computer removed",
    errorMessage: "Could not remove the cloud computer",
    onError: () => {
      void cloud.refetch()
    },
  })

  const pairedOnline =
    pairing !== null &&
    !!runners?.some((runner) => runner.online && !pairing.before.includes(runner.id))

  async function onRename(runner: RunnerSummary) {
    const name = await alert.prompt({
      title: "Rename computer",
      label: "Name",
      defaultValue: runner.name,
      confirmLabel: "Rename",
    })

    if (!name || name === runner.name) return

    renaming.mutate({ runnerId: runner.id, name })
  }

  async function onDelete(runner: RunnerSummary) {
    const confirmed = await alert.confirm({
      title: `Remove ${runner.name}?`,
      description: "Bots set to run on it need another computer until you add it again.",
      destructive: true,
      confirmLabel: "Remove computer",
    })

    if (confirmed) deletion.mutate(runner.id)
  }

  async function onUninstall(runner: RunnerSummary) {
    const confirmed = await alert.confirm({
      title: `Uninstall Vex from ${runner.name}?`,
      description:
        "Its login service and local pairing are removed. Workspace files are kept on the computer.",
      destructive: true,
      confirmLabel: "Uninstall",
    })

    if (confirmed) uninstalling.mutate(runner.id)
  }

  async function onRemoveCloud() {
    const confirmed = await alert.confirm({
      title: "Delete your cloud computer?",
      description: "This permanently deletes the computer and the files stored on it.",
      confirmLabel: "Delete cloud computer",
      destructive: true,
    })

    if (confirmed) removeCloud.mutate()
  }

  const empty = runners?.length === 0 && !desktop.runner && cloudState === "unavailable"
  const cloudBusy = provisionCloud.isPending || removeCloud.isPending

  return (
    <>
      <PageHeader
        title="Computers"
        description="Where Claude Code and Codex bots run, with that computer's own logins and files."
        action={
          <Button
            variant={thisComputer ? "default" : "outline"}
            onClick={() => setPairing({ before: runners?.map((runner) => runner.id) ?? [] })}
          >
            <Plus aria-hidden="true" />
            Add computer
          </Button>
        }
      />
      <div className="grid gap-3">
        <ThisComputerCard runner={desktop.runner} status={desktop.status} />
        {cloudState !== "unavailable" || cloudBusy ? (
          <SettingsList>
            <li className="flex min-h-14 flex-wrap items-center gap-3 p-4">
              <Laptop aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="font-medium">Vex cloud computer</span>
                <span className="text-xs text-muted-foreground">
                  {cloudRunner ? (
                    <RunnerDetail runner={cloudRunner} />
                  ) : (
                    "One computer for all your bots"
                  )}
                </span>
              </span>
              {cloudState === "ready" ? (
                <SettingsStatus tone={cloudRunner?.online ? "success" : "muted"}>
                  {cloudRunner?.online ? "Online" : "Starts on demand"}
                </SettingsStatus>
              ) : null}
              {cloudState === "available" || cloudState === "setting-up" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={cloudBusy}
                  onClick={() => provisionCloud.mutate()}
                >
                  {cloudState === "setting-up" ? "Continue setup" : "Set up"}
                </Button>
              ) : null}
              {cloudRunnerId ? (
                <Button
                  variant="destructive-outline"
                  size="sm"
                  disabled={cloudBusy}
                  onClick={() => void onRemoveCloud()}
                >
                  {cloudState === "removing" ? "Continue deleting" : "Delete…"}
                </Button>
              ) : null}
            </li>
          </SettingsList>
        ) : null}
        {runners === null && !list.isError ? <LoadingState>Loading computers…</LoadingState> : null}
        {pairedRunners && pairedRunners.length > 0 ? (
          <SettingsList>
            {pairedRunners.map((runner) => (
              <li key={runner.id} className="flex min-h-14 items-center gap-3 p-4 text-md">
                <Laptop aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium" title={runner.name}>
                      {runner.name}
                    </span>
                    {runner.id === thisComputerId ? (
                      <Badge variant="secondary">This computer</Badge>
                    ) : null}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    <RunnerDetail runner={runner} />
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
                  busy={deletion.isPending || uninstalling.isPending}
                  onRename={() => void onRename(runner)}
                  onRemove={() => void onDelete(runner)}
                  canUninstall={runner.online && runner.capabilities.includes("uninstall-service")}
                  onUninstall={() => void onUninstall(runner)}
                />
              </li>
            ))}
          </SettingsList>
        ) : null}
        {empty ? (
          <EmptyState
            title="No computers yet"
            description="Add one to run Claude Code and Codex turns on it."
          />
        ) : null}
        {list.isError ? (
          <ErrorState
            message={errorMessage(list.error, "Couldn't load your computers.")}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : null}
      </div>
      <PairDialog
        open={pairing !== null}
        online={pairedOnline}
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
  onRename,
  onRemove,
  canUninstall,
  onUninstall,
}: {
  name: string
  busy: boolean
  onRename: () => void
  onRemove: () => void
  canUninstall: boolean
  onUninstall: () => void
}) {
  return (
    <DropdownMenu>
      <IconTooltip label={`More for ${name}`}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-md text-muted-foreground"
              disabled={busy}
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onClick={onRename}>
          <PencilLine aria-hidden="true" />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {canUninstall ? (
          <DropdownMenuItem variant="destructive" onClick={onUninstall}>
            <Unplug aria-hidden="true" />
            Uninstall from this computer…
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          Remove…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Where the user starts an install and sees the new computer connect. */
function PairDialog({
  open,
  online,
  onClose,
}: {
  open: boolean
  online: boolean
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const origin = new URL(apiOrigin()).origin.replaceAll("'", "'\\''")
  const command =
    origin === "https://app.tryvex.cc"
      ? "curl -fsSL https://app.tryvex.cc/runner/install.sh | bash"
      : `curl -fsSL '${origin}/runner/install.sh' | bash -s -- '${origin}'`

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch {
      toast.error("Couldn't copy the command", {
        description: "Select it and copy it by hand.",
        duration: LASTING_TOAST,
      })
    }
  }

  function close() {
    setCopied(false)
    onClose()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a computer</DialogTitle>
          <DialogDescription>
            Run this command on the computer you want to connect. Follow the terminal prompts to
            approve it in Vex.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <span className="text-xs text-muted-foreground">macOS or Linux · Windows with WSL 2</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 rounded-md border bg-chat-code-surface px-3 py-2 text-xs break-all">
              {command}
            </code>
            <IconButton
              label={copied ? "Copied" : "Copy install command"}
              variant="outline"
              size="md"
              onClick={() => void onCopy()}
            >
              {copied ? <Check /> : <Copy />}
            </IconButton>
          </div>
        </div>
        <output className="flex items-center gap-2 text-xs text-muted-foreground">
          {online ? (
            <>
              <Check className="size-3.5 text-success" aria-hidden="true" /> Computer online.
            </>
          ) : (
            "Waiting for the computer to connect."
          )}
        </output>
        {online ? (
          <DialogFooter>
            <Button onClick={close}>Done</Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
