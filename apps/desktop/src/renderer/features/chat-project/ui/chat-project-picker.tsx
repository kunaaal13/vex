import { useQuery } from "@tanstack/react-query"
import { withChatRunner } from "@vex/core/projects/chat-runner"
import type { ThreadSummary } from "@vex/core/protocol/bot-socket"
import type { Bot } from "@vex/core/protocol/hub-socket"
import type { DirEntry, Project } from "@vex/core/protocol/projects"
import type { RunnerSummary } from "@vex/core/protocol/runner"
import { cn } from "cn"
import { useState } from "react"

import { botTakesProjects, projectsForBot, runnerTakesProjects } from "@/entities/project"
import type { BotThreads } from "@/shared/api/bot-threads"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/ui/command"
import { ChevronDown, Folder, FolderPlus, GitBranch, House, Plus } from "@/shared/ui/icons"
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover"

import { addableFolders } from "../model/folder-choices"
import { useChatProject } from "../model/use-chat-project"

/** The look of the row over the composer: quiet text that lights up on hover. */
const PILL = "h-7 max-w-64 min-w-0 shrink-0 gap-1.5 rounded-lg px-2 text-xs font-normal"

/** What cmdk matches the bot's own folder (its Home) by, with its name; projects and folders use name and path. */
const HOME_VALUE = "home bot folder"

/** Why a runner's home folders cannot be listed now, or null when they can. */
function foldersProblem(runner: RunnerSummary | undefined): string | null {
  if (!runner) return "This computer is no longer connected."

  if (!runner.online) return `${runner.name} is offline. Start it to see its folders.`

  if (!runnerTakesProjects(runner)) return `Update ${runner.name} to work in its folders.`

  return null
}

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
  const { userId, actions } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))
  const runners = useQuery(hubQueries.runners(userId))
  const chatProject = useChatProject(bot.id, thread, chats)
  const [open, setOpen] = useState(false)

  const runBot = withChatRunner(bot, thread.runner)
  const runnerId = runBot.runnerId ?? ""
  const runner = runners.data?.find((item) => item.id === runnerId)
  const problem = foldersProblem(runner)
  const choices = projectsForBot(projects.data ?? [], runBot)
  const current = projects.data?.find((item) => item.id === chatProject.project?.projectId)
  const environment = chatProject.project?.environment ?? "checkout"
  const label = current?.name ?? "Home"

  const listing = useQuery({
    ...hubQueries.runnerDirs(userId, runnerId, null),
    enabled: open && problem === null,
  })

  const folders = addableFolders(listing.data?.dirs ?? [], projects.data ?? [], runnerId)

  const add = useActionMutation({
    mutationFn: (dir: DirEntry) => actions.createProject({ runnerId, path: dir.path }),
    loadingMessage: "Adding the project…",
    successMessage: (project) => `Added ${project.name}`,
    errorMessage: "Could not add the project",
    onSuccess: (project) => chatProject.set(project.id),
  })

  function pickProject(project: Project | null) {
    setOpen(false)

    if (!project) {
      chatProject.set(null)

      return
    }

    // A worktree chat stays one when it moves to another git project.
    chatProject.set(project.id, project.defaultBranch ? environment : "checkout")
  }

  function pickFolder(dir: DirEntry) {
    setOpen(false)
    add.mutate(dir)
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
              disabled={chatProject.pending || add.isPending}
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
        <PopoverContent side="top" align="start" className="w-80 p-0">
          <Command>
            <CommandInput placeholder="Search projects" />
            <CommandList>
              <CommandEmpty>No projects or folders match</CommandEmpty>
              <CommandGroup heading="Projects">
                <CommandItem
                  value={`${HOME_VALUE} ${bot.name}`}
                  data-checked={!current}
                  onSelect={() => pickProject(null)}
                >
                  <House aria-hidden="true" />
                  <span className="grid min-w-0 flex-1">
                    <span className="truncate">Home</span>
                    <span className="truncate text-2xs text-muted-foreground">
                      {bot.name}&apos;s own workspace
                    </span>
                  </span>
                </CommandItem>
                {choices.map((project) => (
                  <CommandItem
                    key={project.id}
                    value={`${project.name} ${project.path}`}
                    data-checked={project.id === current?.id}
                    onSelect={() => pickProject(project)}
                  >
                    <Folder aria-hidden="true" />
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate">{project.name}</span>
                      <span className="truncate font-mono text-2xs text-muted-foreground">
                        {project.path}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup heading={`Folders on ${runner?.name ?? "this computer"}`}>
                {problem ? (
                  <p className="px-2 py-1.5 text-xs text-muted-foreground">{problem}</p>
                ) : null}
                {problem === null && listing.isPending ? (
                  <p className="px-2 py-1.5 text-xs text-muted-foreground">Loading folders…</p>
                ) : null}
                {listing.error ? (
                  <p className="px-2 py-1.5 text-xs text-destructive" role="alert">
                    Could not list the folders. Try again.
                  </p>
                ) : null}
                {folders.map((dir) => (
                  <CommandItem
                    key={dir.path}
                    value={`${dir.name} ${dir.path}`}
                    check={false}
                    disabled={add.isPending}
                    onSelect={() => pickFolder(dir)}
                  >
                    <FolderPlus aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{dir.name}</span>
                    {dir.git ? <Badge variant="secondary">git</Badge> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
              <CommandGroup forceMount>
                <CommandItem forceMount value="add new project" check={false} onSelect={addProject}>
                  <Plus aria-hidden="true" />
                  <span>Add new project…</span>
                </CommandItem>
              </CommandGroup>
            </CommandList>
            <p className="border-t px-3 py-2 text-2xs text-muted-foreground">
              Fixed once you send the first message.
            </p>
          </Command>
        </PopoverContent>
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
