import type {
  DesktopBridge,
  DesktopRunnerState,
  DesktopRunnerStatus,
} from "@kriyabot/protocol/desktop"
import { cn } from "cn"
import { Monitor } from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"

const STATE_LABEL: Record<DesktopRunnerState, string> = {
  unpaired: "Not set up",
  connecting: "Connecting…",
  online: "Online",
}

/** The state line, with the turns running now. */
function stateLine(status: DesktopRunnerStatus): string {
  const turns = status.activeTurns

  if (turns === 0) return STATE_LABEL[status.state]

  return `${STATE_LABEL[status.state]} · ${turns} ${turns === 1 ? "turn" : "turns"} running`
}

/**
 * In the desktop app only: this computer's built-in runner, paired with one click. Bots set to
 * run on it use this computer's Codex and Claude Code logins and files.
 */
export function ThisComputerCard({
  runner,
  status,
}: {
  runner: DesktopBridge["runner"] | null
  status: DesktopRunnerStatus | null
}) {
  const alert = useAlert()
  const { actions } = useHubActions()

  const pairing = useActionMutation({
    loadingMessage: "Setting up this computer…",
    successMessage: "This computer can run bots now",
    errorMessage: "Could not set up this computer",
    mutationFn: async () => {
      if (!runner) throw new Error("Open Kriyabot's desktop app to use this computer")

      const { pairToken } = await actions.createRunnerPairing()

      return runner.pair({ pairToken })
    },
  })

  const unpairing = useActionMutation({
    loadingMessage: "Removing this computer…",
    successMessage: "This computer no longer runs bots",
    errorMessage: "Could not remove this computer",
    mutationFn: async (runnerId: string) => {
      if (!runner) return

      // Stop the runner first, so removing it in Kriya does not read as an outside removal.
      await runner.unpair()
      await actions.deleteRunner(runnerId)
    },
  })

  if (!runner || !status) return null

  const runnerId = status.runnerId
  const paired = runnerId !== null

  async function onUnpair(id: string) {
    const remove = await alert.confirm({
      title: "Stop running bots on this computer?",
      description: "Its bots move back to the cloud sandbox.",
      destructive: true,
      confirmLabel: "Stop",
    })

    if (!remove) return

    unpairing.mutate(id)
  }

  return (
    <section className="grid gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-3">
          <Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="grid min-w-0 gap-0.5">
            <span className="flex items-center gap-2">
              <span className="truncate text-sm font-medium">{status.name ?? "This computer"}</span>
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  status.state === "online" ? "bg-success" : "bg-muted-foreground/40",
                )}
                aria-hidden="true"
              />
              <span className="text-xs text-muted-foreground">{stateLine(status)}</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {paired
                ? "Bots set to run here use this computer's Codex and Claude Code logins. Keep Kriyabot running in the menu bar."
                : "Run Codex and Claude Code bots here, with this computer's own logins and files. Kriyabot then opens at login and keeps running in the menu bar."}
            </span>
          </span>
        </span>
        {runnerId ? (
          <Button
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            disabled={unpairing.isPending}
            onClick={() => void onUnpair(runnerId)}
          >
            Stop using this computer
          </Button>
        ) : (
          <Button disabled={pairing.isPending} onClick={() => pairing.mutate()}>
            Use this computer
          </Button>
        )}
      </div>
      {status.notice ? <p className="text-xs text-warning">{status.notice}</p> : null}
    </section>
  )
}
