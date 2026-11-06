import { type BotAvatarKind, pickAvatar } from "@kriyabot/protocol/bot-avatars"
import { errorMessage } from "@kriyabot/shared/errors"
import { useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { FacePicker } from "@/shared/ui/face-picker"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

/** Create a bot: pick its face, name it, tell it what it is for. */
export function NewBotPage() {
  const navigate = useNavigate()
  const { state, actions } = useHub()
  const [avatar, setAvatar] = useState<BotAvatarKind | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const chosen = avatar ?? pickAvatar(state.bots?.map((bot) => bot.avatar) ?? [])

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setCreating(true)
    setError(null)

    try {
      const bot = await actions.createBot({
        name: formText(form, "name"),
        role: formText(form, "role"),
        avatar: chosen,
      })

      await navigate({ to: "/bots/$botId", params: { botId: bot.id } })
    } catch (cause) {
      setError(errorMessage(cause, "Could not create the bot"))
      setCreating(false)
    }
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-xl p-4 sm:p-8">
        <Card>
          <CardHeader className="justify-items-center text-center">
            <BotAvatar avatar={chosen} size={96} activity={creating ? "thinking" : "idle"} />
            <CardTitle>New bot</CardTitle>
            <CardDescription>
              Pick a face, give it a name, and tell it what it's for.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-5" onSubmit={(event) => void onCreate(event)}>
              <FacePicker value={chosen} onChange={setAvatar} />
              <div className="grid gap-2">
                <Label htmlFor="name">Name</Label>
                <Input id="name" name="name" maxLength={40} placeholder="Scout" required />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="role">Role</Label>
                <Textarea
                  id="role"
                  name="role"
                  maxLength={2000}
                  placeholder="Researches topics and answers in short, sourced bullet points."
                />
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <Button type="submit" disabled={creating}>
                {creating ? "Creating…" : "Create bot"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
