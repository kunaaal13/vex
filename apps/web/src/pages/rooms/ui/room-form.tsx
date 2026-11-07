import { engineById } from "@kriyabot/engines/catalog"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { Loader2 } from "lucide-react"
import { type FormEvent, type ReactNode, useState } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { SettingsCard, SettingsSection } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

/** The engine's short name ("Codex", "Claude Code") for a bot's row. */
const engineName = (bot: Bot) => engineById(bot.engineId)?.label.split(" (")[0] ?? bot.engineId

/**
 * A room's name and members, each bot switched in or out. `aside` sits at the start of the
 * footer (the edit dialog's Delete).
 */
export function RoomForm({
  bots,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  aside,
}: {
  bots: Bot[]
  initial: { name: string; botIds: number[] }
  submitLabel: string
  onSubmit: (input: { name: string; botIds: number[] }) => Promise<void>
  onCancel?: (() => void) | undefined
  aside?: ReactNode
}) {
  const [name, setName] = useState(initial.name)
  const [botIds, setBotIds] = useState(initial.botIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed =
    name.trim() !== initial.name ||
    botIds.toSorted((a, b) => a - b).join() !== initial.botIds.toSorted((a, b) => a - b).join()
  const canSave = !busy && changed && name.trim().length > 0 && botIds.length > 0

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!canSave) return

    setBusy(true)
    setError(null)

    try {
      await onSubmit({ name: name.trim(), botIds })
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the room"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
      <div className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-5 py-4">
        <div className="grid gap-2">
          <Label htmlFor="room-name">Name</Label>
          <Input
            id="room-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            placeholder="Launch planning"
            autoComplete="off"
            required
          />
        </div>

        <SettingsSection title="Members" className="not-first:mt-0">
          <SettingsCard>
            {bots.map((bot) => (
              <div key={bot.id} className="flex items-center gap-2.5 px-3 py-2">
                <BotAvatar avatar={bot.avatar} size={24} />
                <span className="min-w-0 flex-1 truncate text-md font-medium">{bot.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{engineName(bot)}</span>
                <Switch
                  aria-label={`${bot.name} is in this room`}
                  checked={botIds.includes(bot.id)}
                  onCheckedChange={(on) =>
                    setBotIds(on ? [...botIds, bot.id] : botIds.filter((id) => id !== bot.id))
                  }
                />
              </div>
            ))}
          </SettingsCard>
          <p className="px-1 text-xs text-muted-foreground">
            Every member answers each message. @mention one to ask only that bot.
          </p>
        </SettingsSection>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-t border-border-light px-5 py-3">
        {aside}
        {error ? (
          <p className="min-w-0 flex-1 truncate text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : (
          <span className="flex-1" />
        )}
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={!canSave}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
