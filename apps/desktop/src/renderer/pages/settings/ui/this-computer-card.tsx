import type { DesktopBridge, DesktopRunnerStatus } from "@kriyabot/protocol/desktop"
import { Monitor } from "lucide-react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"

/**
 * Until this computer runs bots: one click pairs the app's built-in runner. Once paired, the
 * runner is a row in the list (marked "This computer"), so the card steps aside.
 */
export function ThisComputerCard({
  runner,
  status,
}: {
  runner: DesktopBridge["runner"] | null
  status: DesktopRunnerStatus | null
}) {
  const { actions } = useHubActions()

  const pairing = useActionMutation({
    loadingMessage: "Setting up this computer…",
    successMessage: "This computer can run bots now",
    errorMessage: "Could not set up this computer",
    mutationFn: async () => {
      if (!runner) throw new Error("Restart Kriyabot and try again")

      const { pairToken } = await actions.createRunnerPairing()

      return runner.pair({ pairToken })
    },
  })

  if (!runner || !status || status.runnerId !== null) return null

  return (
    <section className="grid gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-1 items-center gap-3">
          <Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="grid min-w-0 gap-0.5">
            <span className="text-sm font-medium">Run bots on this computer</span>
            <span className="text-xs text-muted-foreground">
              Codex and Claude Code bots use this computer&apos;s own logins and files. Kriyabot
              then opens at login and keeps running in the menu bar.
            </span>
          </span>
        </span>
        <Button disabled={pairing.isPending} onClick={() => pairing.mutate()}>
          Use this computer
        </Button>
      </div>
      {status.notice ? <p className="text-xs text-warning">{status.notice}</p> : null}
    </section>
  )
}
