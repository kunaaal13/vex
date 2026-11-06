import { useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "ok"; text: string }
  | { kind: "failed"; text: string }

/** Basic engines panel: is this user's sandbox up, and which engine CLIs does it carry. */
export function EnginesCard() {
  const { actions } = useHub()
  const [status, setStatus] = useState<Status>({ kind: "idle" })

  async function onCheck() {
    setStatus({ kind: "checking" })

    try {
      const result = await actions.checkSandbox()

      setStatus({ kind: "ok", text: `Sandbox running · Claude Code ${result.claude}` })
    } catch (cause) {
      setStatus({ kind: "failed", text: cause instanceof Error ? cause.message : "Sandbox failed" })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Subscription engines</CardTitle>
        <CardDescription>
          Claude Code, Codex and Cursor run in your own sandbox and sign in with your own account.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Button
          variant="outline"
          disabled={status.kind === "checking"}
          onClick={() => void onCheck()}
        >
          {status.kind === "checking" ? "Starting sandbox…" : "Check sandbox"}
        </Button>
        {status.kind === "ok" ? <p className="text-sm">{status.text}</p> : null}
        {status.kind === "failed" ? (
          <p className="text-sm text-destructive">{status.text}</p>
        ) : null}
      </CardContent>
    </Card>
  )
}
