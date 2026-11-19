import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Box, Loader2 } from "@/shared/ui/icons"
import { SettingsRow } from "@/shared/ui/settings-panel"

type SandboxStatus =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok"; text: string }
  | { kind: "failed"; text: string }

/** Checks the private environment a plan's CLI sign-in runs in. A diagnostic, so it lives in Advanced. */
export function SandboxCard() {
  const { actions } = useHubActions()

  const [status, setStatus] = useState<SandboxStatus>({ kind: "idle" })

  async function onCheck() {
    setStatus({ kind: "checking" })

    try {
      const result = await actions.checkSandbox()

      setStatus({ kind: "ok", text: `Running · ${result.codex} · ${result.claude}` })
    } catch (cause) {
      setStatus({ kind: "failed", text: errorMessage(cause, "The sandbox did not answer") })
    }
  }

  const checking = status.kind === "checking"

  return (
    <SettingsRow
      icon={<Box aria-hidden="true" />}
      title="Plan sign-in sandbox"
      description="The private environment Vex signs you in to Claude and Codex from. Check it when a sign-in keeps failing."
      control={
        <Button variant="outline" disabled={checking} onClick={() => void onCheck()}>
          {checking ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {checking ? "Checking…" : "Check"}
        </Button>
      }
    >
      {status.kind === "ok" || status.kind === "failed" ? (
        <p
          role={status.kind === "failed" ? "alert" : undefined}
          className={cn(
            "pt-2 text-sm",
            status.kind === "ok" ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {status.text}
        </p>
      ) : null}
    </SettingsRow>
  )
}
