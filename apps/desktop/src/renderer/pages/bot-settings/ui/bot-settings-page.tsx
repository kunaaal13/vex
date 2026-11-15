import { useSelector } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, Outlet, useNavigate } from "@tanstack/react-router"
import type { Bot, UpdateBotInput } from "@vex/protocol/hub-socket"
import { CreateBotInput } from "@vex/protocol/hub-socket"
import { cn } from "cn"
import { type ReactNode, useEffect, useRef, useState } from "react"

import { updateCachedBot } from "@/entities/bot"
import { RoleField } from "@/features/role-draft"
import { botQueries } from "@/shared/api/bot-queries"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { resetIfUnchanged, sameValues } from "@/shared/lib/form-reset"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import {
  ArrowLeft,
  BookOpen,
  Brain,
  CalendarClock,
  Cpu,
  LayoutTemplate,
  type IconComponent,
  Pause,
  Trash2,
  UserRound,
  Webhook as WebhookIcon,
  Wrench,
} from "@/shared/ui/icons"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"
import { IconTooltip } from "@/shared/ui/tooltip"

import type { Editing } from "../model/routine-draft"
import { BotSkills } from "./bot-skills"
import { EnginePicker } from "./engine-picker"
import { MemoryCard } from "./memory-card"
import { PublishTemplateCard } from "./publish-template-card"
import { NewRoutineActions, RoutinesCard } from "./routines/routines-card"
import { SecretsCard } from "./secrets-card"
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
  | "/bots/$botId/settings/template"

/** The groups a bot's settings sections are listed under, in order. */
export const BOT_SETTINGS_GROUPS = ["General", "What it can use", "Automation", "Sharing"] as const

export type BotSettingsGroup = (typeof BOT_SETTINGS_GROUPS)[number]

/** A bot's settings sections, in nav order; the app sidebar lists them while one is open. */
export const BOT_SETTINGS_SECTIONS: readonly {
  to: SectionPath
  label: string
  icon: IconComponent
  group: BotSettingsGroup
}[] = [
  { to: "/bots/$botId/settings", label: "Profile", icon: UserRound, group: "General" },
  { to: "/bots/$botId/settings/engine", label: "Engine", icon: Cpu, group: "General" },
  { to: "/bots/$botId/settings/tools", label: "Tools", icon: Wrench, group: "What it can use" },
  { to: "/bots/$botId/settings/skills", label: "Skills", icon: BookOpen, group: "What it can use" },
  { to: "/bots/$botId/settings/memory", label: "Memory", icon: Brain, group: "What it can use" },
  {
    to: "/bots/$botId/settings/routines",
    label: "Routines",
    icon: CalendarClock,
    group: "Automation",
  },
  {
    to: "/bots/$botId/settings/webhooks",
    label: "Webhooks",
    icon: WebhookIcon,
    group: "Automation",
  },
  {
    to: "/bots/$botId/settings/template",
    label: "Template",
    icon: LayoutTemplate,
    group: "Sharing",
  },
]

const ACTIVE_TAB = { className: "bg-secondary text-foreground" }

/**
 * One bot's settings: the open section in a centred column. The app sidebar lists the sections
 * (`BotSettingsNav`); phones, without that sidebar, get them as tabs here.
 */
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
      <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <nav aria-label={`${bot.name} settings`} className="mb-6 md:hidden">
          <div className="mb-3 flex items-center gap-3">
            <IconTooltip label={`Back to ${bot.name}`}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Back to ${bot.name}`}
                render={<Link to="/bots/$botId" params={{ botId }} />}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            </IconTooltip>
            <BotAvatar avatar={bot.avatar} size={28} />
            <p className="truncate text-md font-medium">{bot.name}</p>
          </div>
          <ul className="flex gap-0.5 overflow-x-auto">
            {BOT_SETTINGS_SECTIONS.map(({ to, label, icon: Icon }) => (
              <li key={to}>
                <Link
                  to={to}
                  params={{ botId }}
                  activeOptions={{ exact: true }}
                  className="flex h-8 items-center gap-2 rounded-md px-2.5 text-md whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  activeProps={ACTIVE_TAB}
                >
                  <Icon className="size-4" aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Outlet />
      </div>
    </main>
  )
}

/**
 * Renders a section for a bot that exists (the layout shows loading and missing states). A `form`
 * section is one narrow centred column; a `list` section uses the full width.
 */
function Section({
  botId,
  title,
  description,
  action,
  width = "list",
  children,
}: {
  botId: number
  title: string
  description: ReactNode
  action?: ReactNode
  width?: "form" | "list"
  children: (bot: Bot) => ReactNode
}) {
  const bot = useBot(botId)

  if (!bot) return null

  const form = width === "form"

  return (
    <section aria-label={title} className={cn(form ? "mx-auto w-full max-w-xl" : null)}>
      <PageHeader
        title={title}
        description={description}
        action={action}
        align={form ? "center" : "start"}
      />
      {children(bot)}
    </section>
  )
}

export function BotProfilePage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Profile"
      description="The bot's name and instructions."
      width="form"
    >
      {(bot) =>
        bot.kind === "vector" ? (
          <SettingsEmptyState>
            Vector's name, look and instructions are built in.
          </SettingsEmptyState>
        ) : (
          <div className="grid gap-12">
            <ProfileForm key={bot.id} bot={bot} />
            <SettingsSection title="Background work" className="not-first:mt-0">
              <PauseCard bot={bot} />
            </SettingsSection>
            <SettingsSection title="Danger zone" className="not-first:mt-0">
              <DangerZone bot={bot} />
            </SettingsSection>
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
      width="form"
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
      {(bot) => (
        <div className="grid gap-8">
          <ToolAccess userId={userId} bot={bot} />
          <SecretsCard userId={userId} bot={bot} />
        </div>
      )}
    </Section>
  )
}

export function BotSkillsPage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Skills"
      description={
        <>
          Instructions this bot follows for particular tasks; skills for every bot live in{" "}
          <Link to="/settings/skills" className={QUIET_LINK}>
            Settings
          </Link>
          .
        </>
      }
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
  const routines = useQuery(botQueries.routines(userId, botId))
  const [editing, setEditing] = useState<Editing>(null)

  // While the list is empty its empty state carries the create actions, so the header stays bare.
  const hasRoutines = (routines.data?.length ?? 0) > 0

  return (
    <Section
      botId={botId}
      title="Routines"
      description="Prompts this bot runs on a schedule."
      action={
        hasRoutines ? (
          <NewRoutineActions onNew={(preset) => setEditing({ kind: "new", preset })} />
        ) : null
      }
    >
      {(bot) => (
        <RoutinesCard userId={userId} bot={bot} editing={editing} onEditingChange={setEditing} />
      )}
    </Section>
  )
}

export function BotTemplatePage({ botId }: { botId: number }) {
  return (
    <Section
      botId={botId}
      title="Template"
      description="Share a copy of this bot with everyone on this Vex; its memory, chats, keys and webhooks stay private."
      width="form"
    >
      {(bot) =>
        bot.kind === "vector" ? (
          <SettingsEmptyState>Vector is built in, so it can't be shared.</SettingsEmptyState>
        ) : (
          <PublishTemplateCard bot={bot} />
        )
      }
    </Section>
  )
}

export function BotWebhooksPage({ userId, botId }: { userId: string; botId: number }) {
  return (
    <Section
      botId={botId}
      title="Webhooks"
      description="Secret URLs that wake this bot from another service."
    >
      {(bot) => <WebhooksCard userId={userId} bot={bot} />}
    </Section>
  )
}

function ProfileForm({ bot }: { bot: Bot }) {
  const { userId, actions, invalidateFor } = useHubActions()
  const queryClient = useQueryClient()
  const alert = useAlert()
  const navigate = useNavigate()
  const saveButton = useRef<HTMLButtonElement>(null)
  const restoreSaveFocus = useRef(false)
  const countdownDeadline = useRef<number | null>(null)
  const [countdown, setCountdown] = useState<{
    deadline: number
    remaining: number
    paused: boolean
  } | null>(null)

  function cancelCountdown() {
    countdownDeadline.current = null
    setCountdown(null)
  }

  const deadline = countdown?.paused ? undefined : countdown?.deadline

  useEffect(() => {
    if (deadline === undefined) return undefined

    const timer = setInterval(() => {
      if (countdownDeadline.current !== deadline) return

      const remaining = Math.ceil((deadline - Date.now()) / 1000)

      if (remaining <= 0) {
        countdownDeadline.current = null
        setCountdown(null)
        void navigate({ to: "/bots/$botId", params: { botId: bot.id } })
      } else {
        setCountdown((current) =>
          current && current.remaining !== remaining ? { ...current, remaining } : current,
        )
      }
    }, 100)

    return () => clearInterval(timer)
  }, [deadline, navigate, bot.id])

  const save = useActionMutation({
    mutationFn: actions.updateBot,
    errorMessage: "Could not save profile",
    onError: () => invalidateFor("updateBot"),
  })

  useEffect(() => {
    if ((!countdown && !save.isError) || save.isPending || !restoreSaveFocus.current) return

    restoreSaveFocus.current = false

    if (document.activeElement === document.body) saveButton.current?.focus()
  }, [countdown, save.isError, save.isPending])

  const [pinned, setPinned] = useState<Pick<Bot, "name" | "role" | "avatar"> | null>(null)
  const latest = { name: bot.name, role: bot.role, avatar: bot.avatar }
  const basedOn = pinned ?? latest

  const form = useAppForm({
    defaultValues: basedOn,
    listeners: {
      onChange: () => {
        cancelCountdown()
        setPinned((previous) => previous ?? latest)
      },
    },
    onSubmit: async ({ value, formApi }) => {
      cancelCountdown()
      const patch: UpdateBotInput = { botId: bot.id, expectedProfile: basedOn }

      if (value.name.trim() !== basedOn.name) patch.name = value.name.trim()

      if (value.role.trim() !== basedOn.role) patch.role = value.role.trim()

      const updated = await save.mutateAsync(patch)
      const saved = { name: updated.name, role: updated.role, avatar: updated.avatar }

      queryClient.setQueryData<Bot[]>(hubQueries.bots(userId).queryKey, (bots) =>
        updateCachedBot(bots, updated.id, (item) => {
          const profile = { name: item.name, role: item.role, avatar: item.avatar }

          return sameValues(profile, basedOn) ? { ...item, ...saved } : item
        }),
      )

      const reset = resetIfUnchanged(formApi, value, saved)

      setPinned(reset ? null : saved)

      if (reset) {
        const nextDeadline = Date.now() + 3000

        countdownDeadline.current = nextDeadline
        setCountdown({ deadline: nextDeadline, remaining: 3, paused: false })
      }
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)
  const stale = pinned !== null && !sameValues(pinned, latest)

  useUnsavedChanges(dirty)

  async function loadLatest() {
    const discard = await alert.confirm({
      title: "Discard unsaved changes?",
      description: "Your profile draft will be replaced with the latest version.",
      confirmLabel: "Discard changes",
      destructive: true,
    })

    if (!discard) return

    form.reset(latest)
    setPinned(null)
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        restoreSaveFocus.current = document.activeElement === saveButton.current
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <fieldset className="grid gap-6" disabled={save.isPending}>
        {stale ? (
          <output className="flex flex-wrap items-center gap-2 text-xs text-warning">
            This profile changed elsewhere. Your draft has not changed.
            <Button type="button" variant="outline" size="sm" onClick={() => void loadLatest()}>
              Load latest profile
            </Button>
          </output>
        ) : null}
        <div
          className="grid gap-6"
          onFocusCapture={cancelCountdown}
          onPointerDownCapture={cancelCountdown}
        >
          <div className="flex justify-center">
            <BotAvatar avatar={bot.avatar} size={88} />
          </div>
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
        </div>
        <Button
          ref={saveButton}
          type="submit"
          size="lg"
          className="order-2 w-full"
          disabled={save.isPending}
        >
          {save.isPending ? "Saving…" : "Save profile"}
        </Button>
        {countdown ? (
          <div
            className="order-1 flex animate-in flex-wrap items-center justify-between gap-2 duration-200 fade-in slide-in-from-top-1 motion-reduce:animate-none"
            onFocusCapture={() => {
              countdownDeadline.current = null
              setCountdown((current) => (current ? { ...current, paused: true } : null))
            }}
          >
            <p className="text-sm text-muted-foreground" aria-hidden="true">
              Profile saved
              {countdown.paused ? null : (
                <>
                  {" "}
                  · Opening chat in <span className="tabular-nums">{countdown.remaining}</span>s
                </>
              )}
            </p>
            <output className="sr-only">
              {countdown.paused
                ? "Profile saved. Choose whether to open chat."
                : "Profile saved. Opening chat in three seconds."}
            </output>
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" onClick={cancelCountdown}>
                Stay
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  cancelCountdown()
                  void navigate({ to: "/bots/$botId", params: { botId: bot.id } })
                }}
              >
                Open chat
              </Button>
            </div>
          </div>
        ) : null}
      </fieldset>
    </form>
  )
}

/**
 * Pauses or resumes the whole bot: while paused its routines, check-ins, webhooks, commitment
 * checks and other bots' tasks are skipped (each logged), and chats the user starts still run.
 */
function PauseCard({ bot }: { bot: Bot }) {
  const { userId, actions } = useHubActions()

  const pause = useActionMutation({
    mutationFn: (paused: boolean) => actions.updateBot({ botId: bot.id, paused }),
    optimistic: {
      queryKey: hubQueries.bots(userId).queryKey,
      update: (bots: Bot[] | undefined, paused) =>
        updateCachedBot(bots, bot.id, (item) => ({ ...item, paused })),
    },
    errorMessage: "Could not update the bot",
  })

  return (
    <SettingsCard>
      <SettingsRow
        leading={<Pause aria-hidden="true" />}
        title="Pause bot"
        description="Skips its routines, check-ins, webhooks, commitment checks and tasks from other bots; each skipped run is logged. Chats you start still work."
        control={
          <Switch
            aria-label="Pause bot"
            checked={bot.paused}
            disabled={pause.isPending}
            onCheckedChange={(checked) => pause.mutate(checked)}
          />
        }
      />
    </SettingsCard>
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
    <SettingsCard>
      <SettingsRow
        title="Delete bot"
        description="Removes the bot, its conversation and its memory."
        control={
          <Button
            variant="destructive-outline"
            size="sm"
            disabled={deletion.isPending}
            onClick={() => void onDelete()}
          >
            <Trash2 aria-hidden="true" />
            Delete
          </Button>
        }
      />
    </SettingsCard>
  )
}
