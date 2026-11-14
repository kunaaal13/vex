import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { ChatEnvironment } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { cn } from "cn"

import { botTakesProjects, projectsForBot } from "@/entities/project"
import { useBotAccount } from "@/shared/api/bot-connection"
import type { BotThreads } from "@/shared/api/bot-threads"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ChevronDown, Folder, Plus } from "@/shared/ui/icons"

import { useChatProject } from "../model/use-chat-project"

/** The radio value for "no project": the bot's own folder. */
const BOT_FOLDER = "bot"

/** The look of the row over the composer: quiet text that lights up on hover. */
const PILL = "h-7 shrink-0 gap-1.5 rounded-lg px-2 text-xs font-normal"

/**
 * The project picker over the composer for a CLI bot's chat that has no messages yet: work in the bot's
 * own folder, or in one of the projects on the bot's runner. A cloud bot gets a dimmed pill that
 * says why it has none.
 */
export function ChatProjectPicker({
  bot,
  thread,
  chats,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
}) {
  const { userId } = useBotAccount()
  const projects = useQuery(hubQueries.projects(userId))
  const chatProject = useChatProject(bot.id, thread, chats)

  const choices = projectsForBot(projects.data ?? [], bot)
  const current = projects.data?.find((item) => item.id === chatProject.project?.projectId)
  const worktree = chatProject.project?.environment === "worktree"
  const suffix = worktree ? " · worktree" : ""
  const label = current ? `${current.name}${suffix}` : "Bot's folder"

  if (!botTakesProjects(bot)) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled
        className={cn(PILL, "text-muted-foreground")}
        title="Projects are folders on your computers. Put this bot on a runner in its settings to work in one."
      >
        <Folder aria-hidden="true" className="size-3.5" />
        <span className="max-sm:sr-only">Cloud folder</span>
      </Button>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Works in: ${label}`}
            title="Where this chat works; fixed once you send the first message"
            disabled={chatProject.pending}
            className={cn(
              PILL,
              current ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          />
        }
      >
        <Folder aria-hidden="true" className="size-3.5" />
        <span className="max-w-64 truncate max-sm:sr-only">{label}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-80">
        <DropdownMenuGroup>
          <DropdownMenuLabel>This chat works in</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={chatProject.project ? String(chatProject.project.projectId) : BOT_FOLDER}
            onValueChange={(value) => {
              if (value === BOT_FOLDER) chatProject.set(null)
              else chatProject.set(Number(value))
            }}
          >
            <DropdownMenuRadioItem value={BOT_FOLDER} className="items-start">
              <span className="grid gap-0.5">
                <span>{bot.name}&apos;s folder</span>
                <span className="text-xs text-muted-foreground">Its own workspace, as before.</span>
              </span>
            </DropdownMenuRadioItem>
            {choices.map((project) => (
              <DropdownMenuRadioItem
                key={project.id}
                value={String(project.id)}
                className="items-start"
              >
                <span className="grid min-w-0 gap-0.5">
                  <span className="truncate">{project.name}</span>
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {project.path}
                  </span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {current?.defaultBranch ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Environment</DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={chatProject.project?.environment ?? "checkout"}
                onValueChange={(value) => {
                  const environment = ChatEnvironment.safeParse(value)

                  if (environment.success) chatProject.set(current.id, environment.data)
                }}
              >
                <DropdownMenuRadioItem value="checkout" className="items-start">
                  <span className="grid gap-0.5">
                    <span>In the folder</span>
                    <span className="text-xs text-muted-foreground">
                      Works on what is checked out there now.
                    </span>
                  </span>
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="worktree" className="items-start">
                  <span className="grid gap-0.5">
                    <span>New worktree</span>
                    <span className="text-xs text-muted-foreground">
                      Its own folder and branch, made before the first reply; runs the
                      project&apos;s setup command.
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/settings/projects" />}>
          <Plus aria-hidden="true" />
          {choices.length === 0 ? "Add a project" : "Manage projects"}
        </DropdownMenuItem>
        <DropdownMenuLabel className="font-normal">
          Fixed once you send the first message.
        </DropdownMenuLabel>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
