import type { ThreadSummary } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Project, UpdateProjectInput } from "@kriyabot/protocol/projects"
import { skipToken, useQuery } from "@tanstack/react-query"
import { Link, useMatch } from "@tanstack/react-router"
import { cn } from "cn"
import { useState } from "react"

import { TeamFaces, teamBots } from "@/entities/project"
import { NewProjectChatDialog } from "@/features/start-project-chat"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import { Archive, Folder, MessageSquarePlus, Pin, PinOff, Plus } from "@/shared/ui/icons"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, RAIL } from "./sidebar-rows"

/** Project rows: one line like a bot's, a folder glyph and the name. */
const ROW = cn("h-8", RAIL)

/** A project with an update's pin or archive applied, for the optimistic row. */
function withChanges(project: Project, input: UpdateProjectInput): Project {
  return {
    ...project,
    pinned: input.pinned ?? project.pinned,
    archived: input.archived ?? project.archived,
  }
}

/**
 * The project of the chat open on a bot's page, or null: the chat `?thread=` names, else the one
 * the page opens (the newest that is not a side chat). Reads the chat list the page already
 * loaded; it never fetches one.
 */
function useOpenChatProject(userId: string): number | null {
  const page = useMatch({ from: "/_authed/bots/$botId/", shouldThrow: false })
  const botId = page?.params.botId

  const threads = useQuery<ThreadSummary[]>({
    queryKey: botLiveKeys.threads(userId, botId ?? 0),
    queryFn: skipToken,
  })

  if (!page || !threads.data) return null

  const open =
    threads.data.find((thread) => thread.id === page.search.thread) ??
    threads.data.find((thread) => !thread.side)

  return open?.project?.projectId ?? null
}

/**
 * The sidebar's Projects: the user's live projects, pinned first. A row opens the project's page,
 * which lists its chats across every bot; it is highlighted there and while one of its chats is
 * open. Its team's faces sit at its end; hovering it offers a new chat there. Hidden until there
 * is one; Settings → Projects adds them.
 */
export function ProjectNav({ userId }: { userId: string }) {
  const { actions } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))
  const bots = useQuery(hubQueries.bots(userId))
  const openChatProject = useOpenChatProject(userId)

  const [startIn, setStartIn] = useState<Project | null>(null)
  const [starting, setStarting] = useState(false)

  const live = (projects.data ?? []).filter((project) => !project.archived)

  const update = useActionMutation({
    mutationFn: (input: UpdateProjectInput) => actions.updateProject(input),
    errorMessage: "Could not change the project",
    optimistic: {
      queryKey: hubKeys.resource(userId, "projects"),
      update: (list: Project[] | undefined, input: UpdateProjectInput) =>
        list?.map((item) => (item.id === input.projectId ? withChanges(item, input) : item)),
    },
  })

  function newChat(project: Project) {
    setStartIn(project)
    setStarting(true)
  }

  if (live.length === 0) return null

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Projects</SidebarGroupLabel>
      <IconTooltip label="Add project">
        <SidebarGroupAction render={<Link to="/settings/projects" aria-label="Add project" />}>
          <Plus aria-hidden="true" />
        </SidebarGroupAction>
      </IconTooltip>
      <SidebarMenu>
        {live.map((project) => (
          <ProjectRow
            key={project.id}
            project={project}
            team={teamBots(project, bots.data ?? [])}
            chatOpen={openChatProject === project.id}
            onNewChat={() => newChat(project)}
            onUpdate={(input) => update.mutate(input)}
          />
        ))}
      </SidebarMenu>
      {startIn ? (
        <NewProjectChatDialog
          key={startIn.id}
          project={startIn}
          open={starting}
          onOpenChange={setStarting}
        />
      ) : null}
    </SidebarGroup>
  )
}

/**
 * One project: a row that opens its page, with its team's faces (the first three, quiet) at its
 * end, a hover action for a new chat, and a menu to pin or archive it.
 */
function ProjectRow({
  project,
  team,
  chatOpen,
  onNewChat,
  onUpdate,
}: {
  project: Project
  team: readonly Bot[]
  /** One of its chats is open: the row is highlighted, as the bot's row is. */
  chatOpen: boolean
  onNewChat: () => void
  onUpdate: (input: UpdateProjectInput) => void
}) {
  const page = useMatch({ from: "/_authed/projects/$projectId", shouldThrow: false })

  const current = chatOpen || page?.params.projectId === project.id

  return (
    <SidebarMenuItem>
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <SidebarMenuButton
              tooltip={project.name}
              className={cn(ROW, current ? ACTIVE_ROW.className : null)}
              render={<Link to="/projects/$projectId" params={{ projectId: project.id }} />}
            />
          }
        >
          <Folder aria-hidden="true" className="size-4.5! shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{project.name}</span>
          {project.pinned ? (
            <Pin aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
          {/* Gives way to the hover action, which sits in the same spot. */}
          <TeamFaces
            bots={team}
            className="opacity-60 transition-opacity group-focus-within/menu-item:opacity-0 group-hover/menu-item:opacity-0"
          />
        </ContextMenuTrigger>
        <ContextMenuContent className="w-48">
          <ContextMenuItem onSelect={onNewChat}>
            <MessageSquarePlus aria-hidden="true" />
            New chat in project
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onSelect={() => onUpdate({ projectId: project.id, pinned: !project.pinned })}
          >
            {project.pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
            {project.pinned ? "Unpin" : "Pin"}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => onUpdate({ projectId: project.id, archived: true })}>
            <Archive aria-hidden="true" />
            Archive
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <IconTooltip label="New chat in project">
        <SidebarMenuAction showOnHover aria-label="New chat in project" onClick={onNewChat}>
          <MessageSquarePlus aria-hidden="true" />
        </SidebarMenuAction>
      </IconTooltip>
    </SidebarMenuItem>
  )
}
