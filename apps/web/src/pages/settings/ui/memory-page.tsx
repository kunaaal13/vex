import { errorMessage } from "@kriyabot/shared/errors"
import { Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Textarea } from "@/shared/ui/textarea"

import { SettingsHeader } from "./settings-layout"

const PLACEHOLDER = `# About me

- Name: …
- Work: …
- Timezone: …
- I like answers that are …`

/** USER.md: what every bot knows about the user. Bots may add to it too, after asking. */
export function MemoryPage() {
  const { actions } = useHub()
  const [body, setBody] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void actions.getUserMemory().then((memory) => {
      setBody(memory.body)
      setSaved(memory.body)
    })
  }, [actions])

  async function onSave() {
    if (body === null) return

    setStatus("saving")
    setError(null)

    try {
      await actions.setUserMemory(body)
      setSaved(body)
      setStatus("saved")
    } catch (cause) {
      setError(errorMessage(cause, "Could not save"))
      setStatus("idle")
    }
  }

  const dirty = body !== null && body !== saved

  return (
    <>
      <SettingsHeader
        title="Memory"
        description="What all your bots know about you (USER.md). It goes into every bot's instructions. Bots can add to it too; they ask you first."
      />
      <div className="grid gap-3">
        {body === null ? (
          <Delayed>
            <p className="text-sm text-muted-foreground">Loading…</p>
          </Delayed>
        ) : (
          <Textarea
            aria-label="USER.md"
            value={body}
            onChange={(event) => {
              setBody(event.target.value)
              setStatus("idle")
            }}
            placeholder={PLACEHOLDER}
            spellCheck={false}
            className="min-h-80 font-mono text-sm leading-relaxed"
          />
        )}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-3">
          {status === "saved" && !dirty ? (
            <span className="text-xs text-muted-foreground">Saved</span>
          ) : null}
          <Button disabled={!dirty || status === "saving"} onClick={() => void onSave()}>
            {status === "saving" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            Save
          </Button>
        </div>
      </div>
    </>
  )
}
