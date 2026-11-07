import { errorMessage } from "@kriyabot/shared/errors"
import { Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { MarkdownEditor } from "@/shared/ui/markdown-editor"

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
        karta="What do you know about me?"
        title="Memory"
        description="What every bot knows about you. It goes into each bot's instructions; bots can add to it too, after asking."
      />
      {body === null ? (
        <Delayed>
          <p className="text-sm text-muted-foreground">Loading…</p>
        </Delayed>
      ) : (
        <MarkdownEditor
          label="USER.md"
          value={body}
          onChange={(next) => {
            setBody(next)
            setStatus("idle")
          }}
          placeholder={PLACEHOLDER}
          empty="Your bots know nothing about you yet. Click to write who you are and how you like answers."
          footer={
            <>
              {error ? (
                <p className="mr-auto text-xs text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              {dirty ? (
                <span className="text-xs text-muted-foreground">Unsaved changes</span>
              ) : null}
              {status === "saved" && !dirty ? (
                <span className="text-xs text-muted-foreground">Saved</span>
              ) : null}
              {dirty ? (
                <Button variant="ghost" size="sm" onClick={() => setBody(saved)}>
                  Discard
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={!dirty || status === "saving"}
                onClick={() => void onSave()}
              >
                {status === "saving" ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : null}
                Save
              </Button>
            </>
          }
        />
      )}
    </>
  )
}
