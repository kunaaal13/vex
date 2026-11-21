import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { onlyRunsLabel } from "@vex/core/projects/bot-place"
import type { Project, ProjectTeamInput } from "@vex/core/projects/schema"
import { useState } from "react"

import { type TeamChoice, teamBots, teamChoice } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { MessageSquarePlus, Minus, Plus, UserMinus } from "@/shared/ui/icons"
import { QUIET_LINK } from "@/shared/ui/page-header"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"
import { IconTooltip } from "@/shared/ui/tooltip"

/** A project with a team change applied, for the optimistic list. */
function withTeamChange(project: Project, input: ProjectTeamInput): Project {
  const rest = project.botIds.filter((id) => id !== input.botId)

  return { ...project, botIds: input.member ? [...rest, input.botId] : rest }
}

/** One team member: its face, named on hover; a menu starts a chat with it or takes it off. */
function Member({
  bot,
  project,
  onNewChat,
  onRemove,
}: {
  bot: Bot
  project: Project
  onNewChat: (bot: Bot) => void
  onRemove: (bot: Bot) => void
}) {
  return (
    <DropdownMenu>
      <IconTooltip label={bot.name}>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`${bot.name}, on the team`}
              className="grid shrink-0 cursor-pointer place-items-center rounded-md transition-transform outline-none hover:-translate-y-0.5 focus-visible:focus-ring"
            />
          }
        >
          <BotAvatar avatar={bot.avatar} size={28} />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel className="truncate">{bot.name}</DropdownMenuLabel>
        <DropdownMenuItem disabled={project.archived} onClick={() => onNewChat(bot)}>
          <MessageSquarePlus aria-hidden="true" />
          New chat
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => onRemove(bot)}>
          <UserMinus aria-hidden="true" />
          Remove from team…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Why a bot in the Add bot list cannot be picked, in a word or two; `elsewhere` names its place. */
const NOT_ADDABLE = {
  add: null,
  member: null,
  api: "API model",
  elsewhere: null,
} satisfies Record<TeamChoice, string | null>

/** The Add bot list's groups, in order: who can join, the team, then who cannot. */
interface TeamGroup {
  heading: string
  choices: readonly TeamChoice[]
}

const GROUPS: readonly TeamGroup[] = [
  { heading: "Can join", choices: ["add"] },
  { heading: "On the team", choices: ["member"] },
  { heading: "Only run elsewhere", choices: ["elsewhere"] },
  { heading: "Can't work in folders", choices: ["api"] },
]

/** A bot's role as one short line. */
const roleLine = (bot: Bot) =>
  bot.role
    .split("\n")
    .find((line) => line.trim())
    ?.trim() ?? ""

/**
 * One bot in the Add bot list: its face and name in full colour over its role. One that can join
 * shows a plus that fills in when highlighted, a team member a minus that takes it off; the rest a short reason, without fading.
 */
function AddBotRow({
  bot,
  choice,
  place,
  busy,
  onAdd,
  onRemove,
}: {
  bot: Bot
  choice: TeamChoice
  /** The name of the computer the bot runs on; null: the cloud, or a removed computer. */
  place: string | null
  busy: boolean
  onAdd: () => void
  onRemove: () => void
}) {
  const member = choice === "member"

  const reason = choice === "elsewhere" ? onlyRunsLabel(bot.runnerId, place) : NOT_ADDABLE[choice]

  return (
    <CommandItem
      value={`${bot.name} ${bot.id}`}
      check={false}
      disabled={(choice !== "add" && !member) || busy}
      onSelect={member ? onRemove : onAdd}
      className="items-center gap-3 py-2 data-[disabled=true]:opacity-100"
    >
      <BotAvatar avatar={bot.avatar} size={32} className="shrink-0" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-md font-medium text-foreground" title={bot.name}>
          {bot.name}
        </span>
        <span className="truncate text-xs text-muted-foreground" title={roleLine(bot) || undefined}>
          {roleLine(bot) || "No role yet"}
        </span>
      </span>
      {choice === "add" ? (
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-full border border-border text-muted-foreground transition-colors group-data-[selected=true]/command-item:border-transparent group-data-[selected=true]/command-item:bg-primary group-data-[selected=true]/command-item:text-primary-foreground"
        >
          <Plus className="size-3.5 opacity-100!" />
        </span>
      ) : null}
      {member ? (
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-full border border-border text-muted-foreground transition-colors group-data-[selected=true]/command-item:border-transparent group-data-[selected=true]/command-item:bg-destructive group-data-[selected=true]/command-item:text-destructive-foreground"
        >
          <Minus className="size-3.5 opacity-100!" />
        </span>
      ) : null}
      {reason ? (
        <Badge variant="secondary" className="shrink-0 text-muted-foreground">
          {reason}
        </Badge>
      ) : null}
    </CommandItem>
  )
}

/**
 * A project's team row: the faces of the bots that work there, each with a menu to start a chat or
 * take it off the team (after a confirm), then Add bot, which lists every bot with its role: the
 * Codex and Claude Code bots can join (their chats here run on the project's computer); bots on
 * an API model, or that only run elsewhere, say why not.
 */
export function ProjectTeam({
  project,
  onNewChat,
}: {
  project: Project
  /** Starts a chat in the project with this team member. */
  onNewChat: (bot: Bot) => void
}) {
  const alert = useAlert()
  const { userId, actions } = useHubActions()
  const bots = useQuery(hubQueries.bots(userId))
  const runners = useQuery(hubQueries.runners(userId))

  const [adding, setAdding] = useState(false)

  const team = teamBots(project, bots.data ?? [])
  const choices = (bots.data ?? []).flatMap((bot) =>
    bot.kind === "bot" ? [{ bot, choice: teamChoice(project, bot) }] : [],
  )

  const change = useActionMutation({
    mutationFn: (input: ProjectTeamInput) => actions.setProjectTeam(input),
    errorMessage: "Could not change the team",
    optimistic: {
      queryKey: hubKeys.resource(userId, "projects"),
      update: (list: Project[] | undefined, input: ProjectTeamInput) =>
        list?.map((item) => (item.id === input.projectId ? withTeamChange(item, input) : item)),
    },
  })

  function add(bot: Bot) {
    setAdding(false)
    change.mutate({ projectId: project.id, botId: bot.id, member: true })
  }

  async function remove(bot: Bot) {
    const confirmed = await alert.confirm({
      title: `Remove ${bot.name} from ${project.name}?`,
      description:
        "Its chats here stay on this page, and stop at their next message. Add it back to keep working in them.",
      destructive: true,
      confirmLabel: "Remove from team",
    })

    if (!confirmed) return

    change.mutate({ projectId: project.id, botId: bot.id, member: false })
  }

  return (
    <section aria-label="Team" className="mb-6 flex flex-wrap items-center gap-3">
      <h2 className="text-xs font-medium text-muted-foreground">Team</h2>
      {team.length > 0 ? (
        <ul className="flex items-center gap-1">
          {team.map((bot) => (
            <li key={bot.id} className="flex">
              <Member
                bot={bot}
                project={project}
                onNewChat={onNewChat}
                onRemove={(member) => void remove(member)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-xs text-muted-foreground">No bots yet</span>
      )}
      <Popover open={adding} onOpenChange={setAdding}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            />
          }
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Add bot
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[28rem] max-w-[calc(100vw-2rem)] p-0">
          <Command>
            <CommandInput placeholder="Search bots" />
            <CommandList label="Bots" className="max-h-96">
              <CommandEmpty>
                {choices.length === 0 ? (
                  <>
                    No bots yet.{" "}
                    <Link to="/bots/new" className={QUIET_LINK}>
                      New bot
                    </Link>
                  </>
                ) : (
                  "No bots match."
                )}
              </CommandEmpty>
              {GROUPS.map((group) => {
                const rows = choices.filter((row) => group.choices.includes(row.choice))

                if (rows.length === 0) return null

                return (
                  <CommandGroup key={group.heading} heading={group.heading}>
                    {rows.map(({ bot, choice }) => (
                      <AddBotRow
                        key={bot.id}
                        bot={bot}
                        choice={choice}
                        place={
                          runners.data?.find((runner) => runner.id === bot.runnerId)?.name ?? null
                        }
                        busy={change.isPending}
                        onAdd={() => add(bot)}
                        onRemove={() => {
                          setAdding(false)
                          void remove(bot)
                        }}
                      />
                    ))}
                  </CommandGroup>
                )
              })}
            </CommandList>
            <p className="border-t px-3 py-2 text-2xs text-muted-foreground">
              Any Codex or Claude Code bot can join, unless it only runs elsewhere. Its chats here
              run on this project&apos;s computer.
            </p>
          </Command>
        </PopoverContent>
      </Popover>
    </section>
  )
}
