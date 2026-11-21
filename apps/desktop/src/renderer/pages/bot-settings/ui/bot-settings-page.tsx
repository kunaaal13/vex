import { useSelector } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, Outlet, useNavigate } from "@tanstack/react-router"
import type { Bot, UpdateBotInput } from "@vex/core/bots/schema"
import { CreateBotInput } from "@vex/core/bots/schema"
import { cn } from "cn"
import { type ReactNode, useEffect, useRef, useState } from "react"

import { updateCachedBot } from "@/entities/bot"
import { RoleField } from "@/features/role-draft"
import { botQueries } from "@/shared/api/bot-queries"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useEventListener } from "@/shared/hooks/use-event-listener"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { BOT_SETTINGS_SECTIONS } from "@/shared/lib/bot-settings-sections"
import { resetIfUnchanged, sameValues } from "@/shared/lib/form-reset"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { IconButton } from "@/shared/ui/icon-button"
import { ArrowLeft, Pause, Trash2 } from "@/shared/ui/icons"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader, QUIET_LINK } from "@/shared/ui/page-header"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { Switch } from "@/shared/ui/switch"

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

/** Sections that are one form get the narrow form column; the rest use the list column. */
type SectionWidth = "form" | "list"

/**
 * One bot's settings: the page's one `<main>` scroller. The open section draws its own column,
 * since a form section and a list section differ in width; the loading, failed and missing states
 * draw theirs here. The app sidebar lists the sections; phones get them as a strip in the column.
 */
export function BotSettingsLayout({ botId }: { botId: number }) {
  const { userId } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const bot = bots.data?.find((candidate) => candidate.id === botId) ?? null

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <BotSettingsBody
        bot={bot}
        loaded={Boolean(bots.data)}
        failed={bots.isError}
        retrying={bots.isFetching}
        onRetry={() => void bots.refetch()}
      />
    </main>
  )
}

/** The layout's content: the open section, or why there is none. */
function BotSettingsBody({
  bot,
  loaded,
  failed,
  retrying,
  onRetry,
}: {
  bot: Bot | null
  loaded: boolean
  failed: boolean
  retrying: boolean
  onRetry: () => void
}) {
  if (bot) return <Outlet />

  if (!loaded && failed) {
    return (
      <PageBody>
        <ErrorState message="Couldn't load bot settings." onRetry={onRetry} retrying={retrying} />
      </PageBody>
    )
  }

  if (!loaded) {
    return (
      <PageBody>
        <LoadingState>Loading bot settings…</LoadingState>
      </PageBody>
    )
  }

  return (
    <PageBody>
      <EmptyState
        title="This bot was deleted."
        action={
          <Button variant="outline" size="sm" render={<Link to="/" />}>
            Go home
          </Button>
        }
      />
    </PageBody>
  )
}

/** Whether a sideways list has items past its trailing edge. */
function hasMoreAfter(list: HTMLElement): boolean {
  return list.scrollLeft + list.clientWidth < list.scrollWidth - 1
}

/**
 * The phone's section strip: the bot, a way back to its chat, and its sections as pills. The
 * strip scrolls sideways; a fade on the trailing edge says more sections sit past it, and goes
 * once the last one is in view.
 */
function MobileSectionStrip({ bot }: { bot: Bot }) {
  const scroller = useRef<HTMLUListElement>(null)
  const [more, setMore] = useState(false)

  useEventListener(
    "resize",
    () => {
      if (scroller.current) setMore(hasMoreAfter(scroller.current))
    },
    { target: window },
  )

  // Opening on a section past the edge scrolls it into view, then measures what is left.
  useEffect(() => {
    const list = scroller.current

    if (!list) return

    const active = list.querySelector<HTMLElement>("[aria-current='page']")

    if (active) {
      const left = active.offsetLeft - list.scrollLeft
      const fits = left >= 0 && left + active.offsetWidth <= list.clientWidth

      if (!fits) list.scrollLeft = active.offsetLeft - (list.clientWidth - active.offsetWidth) / 2
    }

    setMore(hasMoreAfter(list))
  }, [])

  return (
    <nav aria-label={`${bot.name} settings`} className="mb-6 md:hidden">
      <div className="mb-3 flex items-center gap-3">
        <IconButton
          label={`Back to ${bot.name}`}
          render={<Link to="/bots/$botId" params={{ botId: bot.id }} />}
        >
          <ArrowLeft />
        </IconButton>
        <BotAvatar avatar={bot.avatar} size={28} />
        <p className="truncate text-md font-medium">{bot.name}</p>
      </div>
      <ul
        ref={scroller}
        onScroll={(event) => setMore(hasMoreAfter(event.currentTarget))}
        className={cn(
          "-mx-4 flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-4 [&::-webkit-scrollbar]:hidden",
          more ? "mask-[linear-gradient(to_right,#000_85%,transparent)]" : null,
        )}
      >
        {BOT_SETTINGS_SECTIONS.map(({ to, label }) => (
          <li key={to} className="shrink-0">
            <Link
              to={to}
              params={{ botId: bot.id }}
              activeOptions={{ exact: true }}
              className="group inline-flex h-11 items-center rounded-full outline-none focus-visible:focus-ring-inset"
            >
              <span className="inline-flex h-8 items-center rounded-full border border-border px-3.5 text-md whitespace-nowrap text-muted-foreground transition-colors group-hover:bg-hover group-hover:text-foreground group-aria-[current=page]:border-control-edge group-aria-[current=page]:bg-selected group-aria-[current=page]:font-medium group-aria-[current=page]:text-foreground">
                {label}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/**
 * Renders a section for a bot that exists (the layout shows loading and missing states) in the
 * page column: a `form` section in the narrow form column, centred; a `list` section full width.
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
  description?: ReactNode
  action?: ReactNode
  width?: SectionWidth
  children: (bot: Bot) => ReactNode
}) {
  const bot = useBot(botId)

  if (!bot) return null

  return (
    <PageBody width={width}>
      <MobileSectionStrip bot={bot} />
      <section aria-label={title}>
        <PageHeader
          title={title}
          description={description}
          action={action}
          align={width === "form" ? "center" : "start"}
        />
        {children(bot)}
      </section>
    </PageBody>
  )
}

export function BotProfilePage({ botId }: { botId: number }) {
  return (
    <Section botId={botId} title="Profile" width="form">
      {(bot) =>
        bot.kind === "vector" ? (
          <EmptyState
            title="Vector is built in"
            description="Its name, look and instructions can't be changed."
          />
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
      description="Choose the model this bot uses."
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
      title="Permissions, apps and keys"
      description="Rules for what this bot may do, the apps it can use, and the keys it holds."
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
            skills settings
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
      description={
        <>
          What this bot remembers. It also reads what all your bots know about you, in{" "}
          <Link to="/settings/memory" className={QUIET_LINK}>
            memory settings
          </Link>
          .
        </>
      }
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
          <EmptyState title="Vector is built in" description="It can't be shared as a template." />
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
  const saveButton = useRef<HTMLButtonElement>(null)
  const restoreSaveFocus = useRef(false)
  const [saved, setSaved] = useState(false)

  const save = useActionMutation({
    mutationFn: actions.updateBot,
    errorMessage: "Could not save profile",
    onError: () => invalidateFor("updateBot"),
  })

  useEffect(() => {
    if ((!saved && !save.isError) || save.isPending || !restoreSaveFocus.current) return

    restoreSaveFocus.current = false

    if (document.activeElement === document.body) saveButton.current?.focus()
  }, [saved, save.isError, save.isPending])

  const [pinned, setPinned] = useState<Pick<Bot, "name" | "role" | "avatar"> | null>(null)
  const latest = { name: bot.name, role: bot.role, avatar: bot.avatar }
  const basedOn = pinned ?? latest

  const form = useAppForm({
    defaultValues: basedOn,
    listeners: {
      onChange: () => {
        setSaved(false)
        setPinned((previous) => previous ?? latest)
      },
    },
    onSubmit: async ({ value, formApi }) => {
      setSaved(false)
      const patch: UpdateBotInput = { botId: bot.id, expectedProfile: basedOn }

      if (value.name.trim() !== basedOn.name) patch.name = value.name.trim()

      if (value.role.trim() !== basedOn.role) patch.role = value.role.trim()

      const updated = await save.mutateAsync(patch)
      const savedProfile = { name: updated.name, role: updated.role, avatar: updated.avatar }

      queryClient.setQueryData<Bot[]>(hubQueries.bots(userId).queryKey, (bots) =>
        updateCachedBot(bots, updated.id, (item) => {
          const profile = { name: item.name, role: item.role, avatar: item.avatar }

          return sameValues(profile, basedOn) ? { ...item, ...savedProfile } : item
        }),
      )

      const reset = resetIfUnchanged(formApi, value, savedProfile)

      setPinned(reset ? null : savedProfile)
      setSaved(reset)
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
          <output className="flex flex-wrap items-center gap-2 text-xs text-warning-text">
            This profile changed elsewhere. Your draft has not changed.
            <Button type="button" variant="outline" size="sm" onClick={() => void loadLatest()}>
              Load latest profile
            </Button>
          </output>
        ) : null}
        <div className="grid gap-6">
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
                    rows={6}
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
        <output className="sr-only">{saved ? "Profile saved" : null}</output>
        {saved ? (
          <div className="order-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground" aria-hidden="true">
              Profile saved
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              render={<Link to="/bots/$botId" params={{ botId: bot.id }} />}
            >
              Open chat
            </Button>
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
        icon={<Pause aria-hidden="true" />}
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
      description: "Its chats, memory, routines and settings go too. This can't be undone.",
      destructive: true,
      confirmLabel: "Delete bot",
    })

    if (!remove) return

    deletion.mutate(bot.id)
  }

  return (
    <SettingsCard>
      <SettingsRow
        title="Delete bot"
        description="Removes the bot with its chats, memory, routines and settings."
        control={
          <Button
            variant="destructive-outline"
            size="sm"
            disabled={deletion.isPending}
            onClick={() => void onDelete()}
          >
            <Trash2 aria-hidden="true" />
            Delete bot…
          </Button>
        }
      />
    </SettingsCard>
  )
}
