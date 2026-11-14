import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Project, ProjectTeamInput } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"

import { botsToAdd, teamBots } from "@/entities/project"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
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
import { MessageSquarePlus, Plus, UserMinus } from "@/shared/ui/icons"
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
              className="grid shrink-0 cursor-pointer place-items-center rounded-full ring-2 ring-background transition-transform outline-none hover:z-10 hover:-translate-y-0.5 focus-visible:z-10 focus-visible:ring-ring"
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
          New chat here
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

/**
 * A project's team row: the faces of the bots that work there, each with a menu to start a chat or
 * take it off the team (after a confirm), then Add bot, which lists the Codex and Claude Code bots
 * on the project's computer that are not on it yet.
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

  const [adding, setAdding] = useState(false)

  const team = teamBots(project, bots.data ?? [])
  const addable = botsToAdd(project, bots.data ?? [])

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
      confirmLabel: "Remove",
    })

    if (!confirmed) return

    change.mutate({ projectId: project.id, botId: bot.id, member: false })
  }

  return (
    <section aria-label="Team" className="mb-6 flex flex-wrap items-center gap-3">
      <h2 className="text-xs font-medium text-muted-foreground">Team</h2>
      {team.length > 0 ? (
        <ul className="flex items-center -space-x-1.5">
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
        <PopoverContent align="start" className="w-72 p-0">
          <Command>
            <CommandInput placeholder="Search bots" />
            <CommandList>
              <CommandEmpty>
                {addable.length === 0
                  ? "Every Codex and Claude Code bot on this computer is on the team. Set a bot's Runs on to this computer to add more."
                  : "No bots match"}
              </CommandEmpty>
              {addable.length > 0 ? (
                <CommandGroup heading="On this computer">
                  {addable.map((bot) => (
                    <CommandItem
                      key={bot.id}
                      value={`${bot.name} ${bot.id}`}
                      check={false}
                      disabled={change.isPending}
                      onSelect={() => add(bot)}
                    >
                      <BotAvatar avatar={bot.avatar} size={20} />
                      <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </section>
  )
}
