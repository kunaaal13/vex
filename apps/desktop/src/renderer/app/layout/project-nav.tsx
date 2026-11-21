import { skipToken, useQuery } from "@tanstack/react-query"
import { Link, useMatch } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ThreadSummary } from "@vex/core/chat/schema"
import type { Project } from "@vex/core/projects/schema"
import { cn } from "cn"
import { useState } from "react"

import { TeamFaces, teamBots } from "@/entities/project"
import { ProjectMenuItems, useProjectActions } from "@/features/manage-project"
import { NewProjectChatDialog } from "@/features/start-project-chat"
import { botLiveKeys } from "@/shared/api/bot-realtime"
import { hubQueries } from "@/shared/api/hub-queries"
import { Folder, Pin, Plus } from "@/shared/ui/icons"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
} from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, MenuRow, RAIL } from "./sidebar-rows"

/** Project rows: one line like a bot's, a folder glyph and the name. */
const ROW = cn(
  "h-10",
  RAIL,
  "group-data-[collapsible=icon]:pl-3.25! [&>svg:first-child]:mx-1 group-data-[collapsible=icon]:[&>svg:first-child]:mx-0",
)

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
  const projects = useQuery(hubQueries.projects(userId))
  const bots = useQuery(hubQueries.bots(userId))
  const openChatProject = useOpenChatProject(userId)

  const [startIn, setStartIn] = useState<Project | null>(null)
  const [starting, setStarting] = useState(false)

  const live = (projects.data ?? []).filter((project) => !project.archived)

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
 * One project: a row that opens its page, with its team's first three faces at its end, and the
 * same menu as the project's ⋯ menu elsewhere (new chat, rename, pin, archive, remove).
 */
function ProjectRow({
  project,
  team,
  chatOpen,
  onNewChat,
}: {
  project: Project
  team: readonly Bot[]
  /** One of its chats is open: the row is highlighted, as the bot's row is. */
  chatOpen: boolean
  onNewChat: () => void
}) {
  const page = useMatch({ from: "/_authed/projects/$projectId", shouldThrow: false })
  const actions = useProjectActions(project)

  const current = chatOpen || page?.params.projectId === project.id

  return (
    <MenuRow
      name={project.name}
      menuClassName="w-48"
      items={<ProjectMenuItems project={project} actions={actions} onNewChat={onNewChat} />}
      row={
        <SidebarMenuButton
          tooltip={project.name}
          isActive={current}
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
      <TeamFaces bots={team} />
    </MenuRow>
  )
}
