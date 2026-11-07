import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { cn } from "cn"
import { Check, Loader2 } from "lucide-react"
import { type FormEvent, useState } from "react"

import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

/** A room's name and members (in speaking order: the order they were picked). */
export function RoomForm({
  bots,
  initial,
  submitLabel,
  onSubmit,
}: {
  bots: Bot[]
  initial: { name: string; botIds: number[] }
  submitLabel: string
  onSubmit: (input: { name: string; botIds: number[] }) => Promise<void>
}) {
  const [name, setName] = useState(initial.name)
  const [botIds, setBotIds] = useState(initial.botIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function toggle(botId: number) {
    setBotIds((current) =>
      current.includes(botId) ? current.filter((id) => id !== botId) : [...current, botId],
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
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
    <form className="grid gap-5" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-2">
        <Label htmlFor="room-name">Name</Label>
        <Input
          id="room-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          placeholder="Launch planning"
          required
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Bots in this room</legend>
        <p className="-mt-1 mb-1 text-xs text-muted-foreground">
          They answer in the order you pick them, unless a message @mentions one.
        </p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {bots.map((bot) => {
            const position = botIds.indexOf(bot.id)
            const picked = position !== -1

            return (
              <li key={bot.id}>
                <button
                  type="button"
                  aria-pressed={picked}
                  onClick={() => toggle(bot.id)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-accent",
                    picked && "border-foreground/40 bg-accent",
                  )}
                >
                  <BotAvatar avatar={bot.avatar} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{bot.name}</span>
                  {picked ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Check className="size-3.5" aria-hidden="true" />
                      {position + 1}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ul>
      </fieldset>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        type="submit"
        className="justify-self-end"
        disabled={busy || !name.trim() || botIds.length === 0}
      >
        {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
        {submitLabel}
      </Button>
    </form>
  )
}
