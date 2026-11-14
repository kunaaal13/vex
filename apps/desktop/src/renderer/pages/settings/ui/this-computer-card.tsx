import type { DesktopBridge, DesktopRunnerStatus } from "@kriyabot/protocol/desktop"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Monitor } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow } from "@/shared/ui/settings-panel"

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
      if (!runner) throw new Error("Restart Kriya and try again")

      const { pairToken } = await actions.createRunnerPairing()

      return runner.pair({ pairToken })
    },
  })

  if (!runner || !status || status.runnerId !== null) return null

  return (
    <SettingsCard>
      <SettingsRow
        leading={<Monitor aria-hidden="true" />}
        title="Run bots on this computer"
        description="Codex and Claude Code bots use this computer's own logins and files; Kriya then keeps running in the menu bar."
        control={
          <Button disabled={pairing.isPending} onClick={() => pairing.mutate()}>
            Use this computer
          </Button>
        }
      >
        {status.notice ? <p className="pt-2 text-xs text-warning">{status.notice}</p> : null}
      </SettingsRow>
    </SettingsCard>
  )
}
