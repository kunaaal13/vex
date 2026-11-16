import { Link, useNavigate } from "@tanstack/react-router"
import { orbOfLook } from "@vex/protocol/bot-avatars"
import { describeSchedule } from "@vex/routines/schedule"
import type { InstallTemplateResult, TemplateListing } from "@vex/templates/template-schema"
import { type ReactNode } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { CalendarClock, ScrollText } from "@/shared/ui/icons"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { StatusChip } from "@/shared/ui/status-chip"

/** The browser's IANA timezone, so a template's routines run on the user's clock. */
function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

/** A titled block inside the dialog. */
function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SettingsSection title={title} className="not-first:mt-4">
      <div className="divide-y divide-border/60">{children}</div>
    </SettingsSection>
  )
}

/** What the template brings: skills, MCP servers, routines and starter prompts. */
function TemplateDetails({ template }: { template: TemplateListing }) {
  return (
    <div className="grid">
      {template.skillSummaries.length > 0 ? (
        <DetailSection title="What it can do">
          {template.skillSummaries.map((skill) => (
            <SettingsRow
              key={skill.name}
              className="px-1 py-3"
              leading={<ScrollText aria-hidden="true" className="text-skill" />}
              title={skill.name}
              description={skill.description}
            />
          ))}
        </DetailSection>
      ) : null}

      {template.servers.length > 0 ? (
        <DetailSection title="Connectors it uses">
          {template.servers.map((server) => (
            <SettingsRow
              key={server.id}
              className="px-1 py-3"
              leading={<ServiceLogo name={server.id} url={server.url} />}
              title={server.title}
              control={
                server.connected ? (
                  <StatusChip tone="success">Connected</StatusChip>
                ) : (
                  <StatusChip tone="warning">Not connected</StatusChip>
                )
              }
            />
          ))}
        </DetailSection>
      ) : null}

      {template.routines.length > 0 ? (
        <DetailSection title="Routines it adds">
          {template.routines.map((routine) => (
            <SettingsRow
              key={routine.name}
              className="px-1 py-3"
              leading={<CalendarClock aria-hidden="true" />}
              title={routine.name}
              description={`${describeSchedule(routine.schedule)}, your time. Added paused: turn it on in the bot's settings.`}
            />
          ))}
        </DetailSection>
      ) : null}

      {template.starterPrompts.length > 0 ? (
        <DetailSection title="Try asking">
          {template.starterPrompts.map((prompt) => (
            <SettingsRow
              key={prompt}
              className="px-1 py-3"
              title={<span className="font-normal">{prompt}</span>}
            />
          ))}
        </DetailSection>
      ) : null}
    </div>
  )
}

/** After an install that left something to do: the servers to connect. */
function InstalledNotice({
  result,
  onOpenBot,
}: {
  result: InstallTemplateResult
  onOpenBot: () => void
}) {
  const { bot, missingServers } = result
  const serverNames = missingServers.map((server) => server.title).join(" and ")
  const pronoun = missingServers.length === 1 ? "it" : "them"

  const summary =
    missingServers.length > 0
      ? `Connect ${serverNames} so ${bot.name} can use ${pronoun}.`
      : `${bot.name} is set up.`

  return (
    <div className="grid gap-4 overflow-y-auto p-5">
      <DialogHeader className="items-center pe-0 text-center">
        <BotAvatar avatar={bot.avatar} size={72} />
        <DialogTitle>{bot.name} is ready</DialogTitle>
        <DialogDescription>{summary}</DialogDescription>
      </DialogHeader>
      {missingServers.length > 0 ? (
        <SettingsCard>
          {missingServers.map((server) => (
            <SettingsRow
              key={server.id}
              leading={<ServiceLogo name={server.id} url={server.url} />}
              title={server.title}
              description={
                server.auth === "token"
                  ? "Add its token under Connected apps → Advanced → Custom connector."
                  : "Sign in once; then allow it in the bot's Tools settings."
              }
            />
          ))}
        </SettingsCard>
      ) : null}
      <DialogFooter>
        {missingServers.length > 0 ? (
          <Button variant="outline" render={<Link to="/settings/mcp" />}>
            Connect apps
          </Button>
        ) : null}
        <Button onClick={onOpenBot}>Open {bot.name}</Button>
      </DialogFooter>
    </div>
  )
}

/**
 * A template's details with its Add button. Adding installs the bot and opens it, or first says
 * what is left to connect. The creator of a published template can unpublish it here.
 */
export function TemplateDialog({
  template,
  onOpenChange,
  onUnpublished,
}: {
  template: TemplateListing | null
  onOpenChange: (open: boolean) => void
  onUnpublished: () => void
}) {
  const navigate = useNavigate()
  const alert = useAlert()
  const { actions, invalidateFor } = useHubActions()

  const install = useActionMutation({
    mutationFn: (target: TemplateListing) =>
      actions.installTemplate(
        target.id,
        browserTimezone(),
        target.hasAvatarPreview === false ? undefined : orbOfLook(target.avatar),
        // The avatar above is the face the gallery showed; install it unchanged.
        true,
      ),
    onSuccess: async (installed) => {
      if (installed.missingServers.length === 0) await openBot(installed.bot.id)
    },
    onError: () => {
      void invalidateFor("installTemplate")
    },
    loadingMessage: "Adding bot…",
    successMessage: "Bot added",
    errorMessage: "Could not add bot",
  })

  const unpublish = useActionMutation({
    mutationFn: actions.unpublishTemplate,
    onSuccess: () => {
      onOpenChangeAndReset(false)
      onUnpublished()
    },
    loadingMessage: "Unpublishing template…",
    successMessage: "Template unpublished",
    errorMessage: "Could not unpublish template",
  })

  const adding = install.isPending
  const result = install.data && install.data.missingServers.length > 0 ? install.data : null

  function onOpenChangeAndReset(open: boolean) {
    if (!open) {
      install.reset()
    }

    onOpenChange(open)
  }

  async function openBot(botId: number) {
    onOpenChangeAndReset(false)
    await navigate({ to: "/bots/$botId", params: { botId } })
  }

  async function onUnpublish(target: TemplateListing) {
    const confirmed = await alert.confirm({
      title: `Unpublish ${target.name}?`,
      description:
        "It leaves the gallery for everyone. Bots people already added from it keep working.",
      confirmLabel: "Unpublish",
      destructive: true,
    })

    if (!confirmed) return

    unpublish.mutate(target.id)
  }

  return (
    <Dialog open={template !== null} onOpenChange={onOpenChangeAndReset}>
      <DialogContent className="flex max-h-[min(40rem,calc(100dvh-6rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        {template && result ? (
          <InstalledNotice result={result} onOpenBot={() => void openBot(result.bot.id)} />
        ) : null}
        {template && !result ? (
          <>
            <DialogHeader className="shrink-0 flex-row items-center gap-4 border-b border-border-light p-5 pb-4">
              {template.hasAvatarPreview !== false ? (
                <BotAvatar avatar={template.avatar} size={64} />
              ) : null}
              <div className="grid min-w-0 gap-1">
                <DialogTitle>{template.name}</DialogTitle>
                <p className="text-xs text-muted-foreground">
                  {template.category} · by {template.creator}
                </p>
              </div>
            </DialogHeader>
            {/* Only the details scroll; the name and the Add button stay in view. */}
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-5 py-4">
              <DialogDescription className="whitespace-pre-line">
                {template.description}
              </DialogDescription>
              <TemplateDetails template={template} />
            </div>
            <DialogFooter className="shrink-0 items-center border-t border-border-light px-5 py-3">
              {template.mine ? (
                <Button
                  disabled={unpublish.isPending || adding}
                  variant="destructive-outline"
                  onClick={() => void onUnpublish(template)}
                >
                  Unpublish
                </Button>
              ) : null}
              <Button
                disabled={adding || unpublish.isPending}
                onClick={() => install.mutate(template)}
              >
                {adding ? "Adding…" : "Add"}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
