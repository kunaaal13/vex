import type { BotAvatarKind } from "@kriyabot/protocol/bot-avatars"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { Link, useNavigate } from "@tanstack/react-router"
import { ArrowLeft } from "lucide-react"
import { type FormEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Delayed } from "@/shared/ui/delayed"
import { FacePicker } from "@/shared/ui/face-picker"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Textarea } from "@/shared/ui/textarea"

import { BotSkills } from "./bot-skills"
import { EnginePicker } from "./engine-picker"
import { MemoryCard } from "./memory-card"
import { RoutinesCard } from "./routines-card"
import { ToolAccess } from "./tool-access"
import { WebhooksCard } from "./webhooks-card"

/** One bot's edit page: profile, engine and model, tools, and deleting it. */
export function BotSettingsPage({ userId, botId }: { userId: string; botId: number }) {
  const { state } = useHub()
  const bot = state.bots?.find((candidate) => candidate.id === botId)

  if (!bot) {
    return (
      <main className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground">
        {state.bots === null ? <Delayed>Loading…</Delayed> : "This bot no longer exists."}
      </main>
    )
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto grid w-full max-w-2xl gap-6 p-4 sm:p-8">
        <header className="flex items-center gap-4">
          <Button asChild variant="ghost" size="icon" aria-label={`Back to ${bot.name}`}>
            <Link to="/bots/$botId" params={{ botId }}>
              <ArrowLeft aria-hidden="true" />
            </Link>
          </Button>
          <BotAvatar avatar={bot.avatar} size={44} />
          <div className="grid min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight">{bot.name}</h1>
            <p className="text-sm text-muted-foreground">Bot settings</p>
          </div>
        </header>

        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>How the bot looks and what it is told to be.</CardDescription>
          </CardHeader>
          <CardContent>
            <ProfileForm key={bot.id} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Engine</CardTitle>
            <CardDescription>
              The model that answers. Subscription engines use your own sign-in from Settings.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EnginePicker key={bot.id} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Tools</CardTitle>
            <CardDescription>
              Which MCP servers the bot may call, and when it must ask you first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ToolAccess userId={userId} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Memory</CardTitle>
            <CardDescription>
              What this bot remembers. It also reads what all your bots know about you, in Settings
              → Memory.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <MemoryCard userId={userId} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Routines</CardTitle>
            <CardDescription>
              Prompts this bot runs on a schedule, each in its own chat. You get a notification when
              one finishes while you are away.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RoutinesCard userId={userId} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Webhooks</CardTitle>
            <CardDescription>
              Secret URLs that wake this bot when another service sends something.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <WebhooksCard userId={userId} bot={bot} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Skills</CardTitle>
            <CardDescription>
              Instructions this bot follows for particular tasks. "All bots" skills are set in
              Settings → Skills.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BotSkills bot={bot} />
          </CardContent>
        </Card>

        <DangerZone bot={bot} />
      </div>
    </main>
  )
}

function ProfileForm({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const [avatar, setAvatar] = useState<BotAvatarKind>(bot.avatar)
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle")
  const [error, setError] = useState<string | null>(null)

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    setStatus("saving")
    setError(null)

    try {
      await actions.updateBot({
        botId: bot.id,
        name: formText(form, "name"),
        role: formText(form, "role"),
        avatar,
      })
      setStatus("saved")
    } catch (cause) {
      setError(errorMessage(cause, "Could not save"))
      setStatus("idle")
    }
  }

  return (
    <form className="grid gap-5" onSubmit={(event) => void onSave(event)}>
      <FacePicker
        value={avatar}
        onChange={(kind) => {
          setAvatar(kind)
          setStatus("idle")
        }}
      />
      <div className="grid gap-2">
        <Label htmlFor="bot-name">Name</Label>
        <Input id="bot-name" name="name" maxLength={40} defaultValue={bot.name} required />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="bot-role">Role</Label>
        <Textarea
          id="bot-role"
          name="role"
          maxLength={2000}
          rows={5}
          defaultValue={bot.role}
          placeholder="What this bot is for and how it should answer."
        />
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex items-center justify-end gap-3">
        {status === "saved" ? <span className="text-xs text-muted-foreground">Saved</span> : null}
        <Button type="submit" disabled={status === "saving"}>
          {status === "saving" ? "Saving…" : "Save profile"}
        </Button>
      </div>
    </form>
  )
}

function DangerZone({ bot }: { bot: Bot }) {
  const { actions } = useHub()
  const alert = useAlert()
  const navigate = useNavigate()

  async function onDelete() {
    const remove = await alert.confirm({
      title: `Delete ${bot.name}?`,
      description: "Its whole conversation goes too. This cannot be undone.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    await actions.deleteBot(bot.id)
    await navigate({ to: "/" })
  }

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>Delete bot</CardTitle>
        <CardDescription>Removes the bot, its conversation and its memory.</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="destructive" onClick={() => void onDelete()}>
          Delete {bot.name}
        </Button>
      </CardContent>
    </Card>
  )
}
