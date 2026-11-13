import type { Bot } from "@kriyabot/protocol/hub-socket"
import { CreateBotInput } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"
import { Link, Outlet, useNavigate } from "@tanstack/react-router"
import {
  ArrowLeft,
  BookOpen,
  Brain,
  CalendarClock,
  Cpu,
  type LucideIcon,
  UserRound,
  Webhook as WebhookIcon,
  Wrench,
} from "lucide-react"
import { type ReactNode } from "react"

import { RoleField } from "@/features/role-draft"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { resetIfUnchanged } from "@/shared/lib/form-reset"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Delayed } from "@/shared/ui/delayed"
import { FacePicker } from "@/shared/ui/face-picker"
import { SettingsEmptyState } from "@/shared/ui/settings-panel"

import { BotSkills } from "./bot-skills"
import { EnginePicker } from "./engine-picker"
import { MemoryCard } from "./memory-card"
import { PublishTemplateCard } from "./publish-template-card"
import { RoutinesCard } from "./routines/routines-card"
import { ToolAccess } from "./tool-access"
import { WebhooksCard } from "./webhooks-card"

/** The bot a settings section edits, or null while the roster loads or once it is gone. */
function useBot(botId: number): Bot | null | undefined {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))

  if (!bots.data) return undefined

  return bots.data.find((candidate) => candidate.id === botId) ?? null
}

type SectionPath =
  | "/bots/$botId/settings"
  | "/bots/$botId/settings/engine"
  | "/bots/$botId/settings/tools"
  | "/bots/$botId/settings/skills"
  | "/bots/$botId/settings/memory"
  | "/bots/$botId/settings/routines"
  | "/bots/$botId/settings/webhooks"

const SECTIONS: readonly { to: SectionPath; label: string; icon: LucideIcon }[] = [
  { to: "/bots/$botId/settings", label: "Profile", icon: UserRound },
  { to: "/bots/$botId/settings/engine", label: "Engine", icon: Cpu },
  { to: "/bots/$botId/settings/tools", label: "Tools", icon: Wrench },
  { to: "/bots/$botId/settings/skills", label: "Skills", icon: BookOpen },
  { to: "/bots/$botId/settings/memory", label: "Memory", icon: Brain },
  { to: "/bots/$botId/settings/routines", label: "Routines", icon: CalendarClock },
  { to: "/bots/$botId/settings/webhooks", label: "Webhooks", icon: WebhookIcon },
]

const ACTIVE_SECTION = { className: "bg-sidebar-selected text-foreground" }

/** One bot's settings: its sections in a side list (tabs on phones), the open one beside it. */
export function BotSettingsLayout({ botId }: { botId: number }) {
  const bot = useBot(botId)

  if (!bot) {
    return (
      <main className="grid flex-1 place-items-center p-8 text-md text-muted-foreground">
        {bot === undefined ? <Delayed>Loading…</Delayed> : "This bot no longer exists."}
      </main>
    )
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 sm:p-8 md:flex-row md:gap-10">
        <nav aria-label={`${bot.name} settings`} className="shrink-0 md:w-52">
          <div className="mb-4 flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Back to ${bot.name}`}
              render={<Link to="/bots/$botId" params={{ botId }} />}
            >
              <ArrowLeft aria-hidden="true" />
            </Button>
            <BotAvatar avatar={bot.avatar} size={32} />
            <div className="grid min-w-0">
              <p className="truncate text-md font-semibold">{bot.name}</p>
              <p className="text-2xs text-muted-foreground">Bot settings</p>
            </div>
          </div>
          <ul className="flex gap-0.5 overflow-x-auto md:flex-col">
            {SECTIONS.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  params={{ botId }}
                  activeOptions={{ exact: true }}
                  className="flex h-(--app-density-row-height) items-center gap-2 rounded-md px-2 text-md whitespace-nowrap text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
                  activeProps={ACTIVE_SECTION}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 flex-1">
          <Outlet />
        </div>
      </div>
    </main>
  )
}

/** The title block every bot settings section opens with. */
function SectionHeader({ title, description }: { title: string; description: string }) {
  return (
    <header className="mb-5 grid gap-1 border-b border-app-surface-divider pb-4">
      <h1 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.02em]">
        {title}
      </h1>
      <p className="max-w-prose text-md text-muted-foreground">{description}</p>
    </header>
  )
}

/** Renders a section for a bot that exists (the layout shows loading and missing states). */
function Section({
  botId,
  title,
  description,
  children,
}: {
  botId: number
  title: string
  description: string
  children: (bot: Bot) => ReactNode
}) {
  const bot = useBot(botId)

  if (!bot) return null

  return (
    <section aria-label={title}>
      <SectionHeader title={title} description={description} />
      {children(bot)}
    </section>
  )
}

export function BotProfilePage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Profile"
      description="How the bot looks and what it is told to be."
    >
      {(bot) =>
        bot.kind === "karta" ? (
          <SettingsEmptyState>
            Karta's name, look and instructions are built in, so it always knows how to set up
            Kriya. You can change the engine and model it runs on under Engine.
          </SettingsEmptyState>
        ) : (
          <div className="grid gap-8">
            <ProfileForm key={bot.id} bot={bot} />
            <PublishTemplateCard bot={bot} />
            <DangerZone bot={bot} />
          </div>
        )
      }
    </Section>
  )
}

export function BotEnginePage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Engine"
      description="The model that answers. Subscription engines use your own sign-in from Settings."
    >
      {(bot) => <EnginePicker key={bot.id} bot={bot} />}
    </Section>
  )
}

export function BotToolsPage({ userId, botId }: { userId: string; botId: number }) {
  return (
    <Section
      botId={botId}
      title="Tools"
      description="Which tools the bot may use, and when it must ask you first."
    >
      {(bot) => <ToolAccess userId={userId} bot={bot} />}
    </Section>
  )
}

export function BotSkillsPage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Skills"
      description='Instructions this bot follows for particular tasks. "All bots" skills are set in Settings → Skills.'
    >
      {(bot) => <BotSkills bot={bot} />}
    </Section>
  )
}

export function BotMemoryPage({ userId, botId }: { userId: string; botId: number }) {
  return (
    <Section
      botId={botId}
      title="Memory"
      description="What this bot remembers. It also reads what all your bots know about you, in Settings → Memory."
    >
      {(bot) => <MemoryCard userId={userId} bot={bot} />}
    </Section>
  )
}

export function BotRoutinesPage({ userId, botId }: { userId: string; botId: number }) {
  return (
    <Section
      botId={botId}
      title="Routines"
      description="Prompts this bot runs on a schedule, each in its own chat. You get a notification when one finishes while you are away."
    >
      {(bot) => <RoutinesCard userId={userId} bot={bot} />}
    </Section>
  )
}

export function BotWebhooksPage({ userId, botId }: { userId: string; botId: number }) {
  return (
    <Section
      botId={botId}
      title="Webhooks"
      description="Secret URLs that wake this bot when another service sends something."
    >
      {(bot) => <WebhooksCard userId={userId} bot={bot} />}
    </Section>
  )
}

function ProfileForm({ bot }: { bot: Bot }) {
  const { actions } = useHubActions()

  const save = useActionMutation({
    mutationFn: actions.updateBot,
    successMessage: "Profile saved",
    errorMessage: "Could not save profile",
  })

  const form = useAppForm({
    defaultValues: { name: bot.name, role: bot.role, avatar: bot.avatar },
    onSubmit: async ({ value, formApi }) => {
      const saved = { ...value, name: value.name.trim() }

      await save.mutateAsync({ botId: bot.id, ...saved })
      resetIfUnchanged(formApi, value, saved)
    },
  })

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <fieldset className="grid gap-5" disabled={save.isPending}>
        <form.Field name="avatar">
          {(field) => <FacePicker value={field.state.value} onChange={field.handleChange} />}
        </form.Field>
        <form.AppField name="name" validators={{ onBlur: CreateBotInput.shape.name }}>
          {(field) => <field.TextField label="Name" maxLength={40} required />}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.name}>
          {(name) => (
            <form.Field name="role">
              {(field) => (
                <RoleField
                  botName={name}
                  id="bot-role"
                  rows={8}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  placeholder="What this bot is for and how it should answer."
                />
              )}
            </form.Field>
          )}
        </form.Subscribe>
        <div className="flex items-center justify-end gap-3">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save profile"}
          </Button>
        </div>
      </fieldset>
    </form>
  )
}

function DangerZone({ bot }: { bot: Bot }) {
  const { actions, forgetBot } = useHubActions()
  const alert = useAlert()
  const navigate = useNavigate()

  const deletion = useActionMutation({
    mutationFn: actions.deleteBot,
    // Leave the bot's pages before its caches go, so they never render "not found".
    onSuccess: async (_, botId) => {
      await navigate({ to: "/" })
      void forgetBot(botId)
    },
    loadingMessage: "Deleting bot…",
    successMessage: "Bot deleted",
    errorMessage: "Could not delete bot",
  })

  async function onDelete() {
    const remove = await alert.confirm({
      title: `Delete ${bot.name}?`,
      description: "Its whole conversation goes too. This cannot be undone.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    deletion.mutate(bot.id)
  }

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>Delete bot</CardTitle>
        <CardDescription>Removes the bot, its conversation and its memory.</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="destructive" disabled={deletion.isPending} onClick={() => void onDelete()}>
          Delete {bot.name}
        </Button>
      </CardContent>
    </Card>
  )
}
