import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { withChatRunner } from "@vex/core/projects/chat-runner"
import type { Project } from "@vex/core/projects/schema"
import { cn } from "cn"
import { lazy, Suspense, useState } from "react"

import { botTakesProjects } from "@/entities/project"
import type { BotThreads } from "@/shared/api/bot-threads"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { Button } from "@/shared/ui/button"
import { ChevronDown, Folder, GitBranch, House } from "@/shared/ui/icons"
import { Popover, PopoverTrigger } from "@/shared/ui/popover"

import { useChatProject } from "../model/use-chat-project"

/** The look of the row over the composer: quiet text that lights up on hover. */
const PILL = "h-7 max-w-64 min-w-0 shrink-0 gap-1.5 rounded-lg px-2 text-xs font-normal"

const ProjectChoices = lazy(() =>
  import("./chat-project-choices").then((module) => ({ default: module.ProjectChoices })),
)

/**
 * The project picker over a CLI bot's empty chat: Home (the bot's own folder), a project on the computer the
 * chat runs on, or one of that computer's home folders (added as a project when picked); "Add new
 * project" opens the full dialog. A git project gets a Worktree switch beside it. In the cloud it is
 * a dimmed pill that says why there are no projects.
 */
export function ChatProjectPicker({
  bot,
  thread,
  chats,
  onAddProject,
}: {
  bot: Bot
  thread: ThreadSummary
  chats: BotThreads
  /** Opens the add-project dialog; the page picks the project it adds. */
  onAddProject: () => void
}) {
  const { userId } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))
  const chatProject = useChatProject(bot.id, thread, chats)
  const [open, setOpen] = useState(false)

  const runBot = withChatRunner(bot, thread.runner)
  const current = projects.data?.find((item) => item.id === chatProject.project?.projectId)
  const environment = chatProject.project?.environment ?? "checkout"
  const label = current?.name ?? "Home"

  function pickProject(project: Project | null) {
    setOpen(false)

    if (!project) {
      chatProject.set(null)

      return
    }

    // A worktree chat stays one when it moves to another git project.
    chatProject.set(project.id, project.defaultBranch ? environment : "checkout")
  }

  function addProject() {
    setOpen(false)
    onAddProject()
  }

  if (!botTakesProjects(runBot)) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled
        className={cn(PILL, "text-muted-foreground")}
        title="The cloud has no projects. Run this chat on one of your computers to work in a folder there."
      >
        <Folder aria-hidden="true" className="size-3.5" />
        <span className="max-sm:sr-only">Cloud folder</span>
      </Button>
    )
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Works in ${label}; change`}
              title="Where this chat works; fixed once you send the first message"
              disabled={chatProject.pending}
              className={cn(
                PILL,
                current ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            />
          }
        >
          {current ? (
            <Folder aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <House aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span className="min-w-0 truncate max-sm:sr-only">{label}</span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
        </PopoverTrigger>
        {open ? (
          <Suspense fallback={null}>
            <ProjectChoices
              bot={bot}
              thread={thread}
              current={current}
              onPickProject={pickProject}
              onAddProject={addProject}
            />
          </Suspense>
        ) : null}
      </Popover>
      {current?.defaultBranch ? (
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={environment === "worktree"}
          title={
            environment === "worktree"
              ? "Works in its own worktree and branch, made before the first reply"
              : "Works on what is checked out in the folder now. Turn on for a worktree of its own."
          }
          disabled={chatProject.pending}
          onClick={() =>
            chatProject.set(current.id, environment === "worktree" ? "checkout" : "worktree")
          }
          className={cn(
            PILL,
            environment === "worktree"
              ? "bg-hover text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="max-sm:sr-only">Worktree</span>
        </Button>
      ) : null}
    </>
  )
}
