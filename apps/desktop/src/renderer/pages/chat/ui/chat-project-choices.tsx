import { useQuery } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import { withChatRunner } from "@vex/core/projects/chat-runner"
import type { DirEntry, Project } from "@vex/core/projects/schema"
import type { RunnerSummary } from "@vex/core/protocol/runner"

import { projectsForBot, runnerTakesProjects } from "@/entities/project"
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
import { Delayed } from "@/shared/ui/delayed"
import { Folder, FolderPlus, House, Plus } from "@/shared/ui/icons"
import { PopoverContent } from "@/shared/ui/popover"

import { addableFolders } from "../model/folder-choices"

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
 * The project list in a CLI bot's empty chat: Home (the bot's own folder), a project on the computer
 * the chat runs on, or one of that computer's home folders, added as a project when picked. Loaded
 * when the picker first opens; "Add new project" hands back to the page's dialog.
 */
export function ProjectChoices({
  bot,
  thread,
  current,
  onPickProject,
  onAddProject,
}: {
  bot: Bot
  thread: ThreadSummary
  /** The project the chat works in now; null is the bot's Home. */
  current: Project | undefined
  onPickProject: (project: Project | null) => void
  onAddProject: () => void
}) {
  const { userId, actions } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))
  const runners = useQuery(hubQueries.runners(userId))

  const runBot = withChatRunner(bot, thread.runner)
  const runnerId = runBot.runnerId ?? ""
  const runner = runners.data?.find((item) => item.id === runnerId)
  const problem = foldersProblem(runner)
  const choices = projectsForBot(projects.data ?? [], runBot)

  const listing = useQuery({
    ...hubQueries.runnerDirs(userId, runnerId, null),
    enabled: problem === null,
  })

  const folders = addableFolders(listing.data?.dirs ?? [], projects.data ?? [], runnerId)

  const add = useActionMutation({
    mutationFn: (dir: DirEntry) => actions.createProject({ runnerId, path: dir.path }),
    loadingMessage: "Adding the project…",
    successMessage: (project) => `Added ${project.name}`,
    errorMessage: "Could not add the project",
    onSuccess: (project) => onPickProject(project),
  })

  return (
    <PopoverContent side="top" align="start" className="w-80 p-0">
      <Command>
        <CommandInput placeholder="Search projects" />
        <CommandList label="Projects">
          <CommandEmpty>No projects or folders match.</CommandEmpty>
          <CommandGroup heading="Projects">
            <CommandItem
              value={`${HOME_VALUE} ${bot.name}`}
              data-checked={!current}
              onSelect={() => onPickProject(null)}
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
                onSelect={() => onPickProject(project)}
              >
                <Folder aria-hidden="true" />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate" title={project.name}>
                    {project.name}
                  </span>
                  <span
                    className="truncate font-mono text-2xs text-muted-foreground"
                    title={project.path}
                  >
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
              <Delayed>
                <output className="block px-2 py-1.5 text-xs text-muted-foreground">
                  Loading folders…
                </output>
              </Delayed>
            ) : null}
            {listing.error ? (
              <div
                className="flex flex-wrap items-center gap-x-2 px-2 py-1.5 text-xs text-destructive"
                role="alert"
              >
                <p>Could not list the folders.</p>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={listing.isFetching}
                  onClick={() => void listing.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : null}
            {folders.map((dir) => (
              <CommandItem
                key={dir.path}
                value={`${dir.name} ${dir.path}`}
                check={false}
                disabled={add.isPending}
                onSelect={() => add.mutate(dir)}
              >
                <FolderPlus aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{dir.name}</span>
                {dir.git ? <Badge variant="secondary">git</Badge> : null}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup forceMount>
            <CommandItem forceMount value="add new project" check={false} onSelect={onAddProject}>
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
  )
}
