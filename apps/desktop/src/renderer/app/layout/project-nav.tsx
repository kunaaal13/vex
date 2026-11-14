import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Project, ProjectChat, UpdateProjectInput } from "@kriyabot/protocol/projects"
import { useQuery } from "@tanstack/react-query"
import { Link, useMatch, useNavigate } from "@tanstack/react-router"
import { cn } from "cn"
import { useState } from "react"
import { z } from "zod"

import { faceState } from "@/entities/bot"
import { BranchChip, useProjectChats } from "@/entities/project"
import { NewProjectChatDialog } from "@/features/start-project-chat"
import { useHubActions } from "@/shared/api/hub"
import { hubKeys } from "@/shared/api/hub-keys"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useStoredState } from "@/shared/hooks/use-stored-state"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu"
import {
  Archive,
  ChevronRight,
  Folder,
  MessageSquarePlus,
  Pin,
  PinOff,
  Plus,
} from "@/shared/ui/icons"
import {
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/shared/ui/sidebar"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ACTIVE_ROW, RAIL } from "./sidebar-rows"

/** Project rows: one line like a bot's, a folder glyph, the name, its branch quiet on the right. */
const ROW = cn("h-8", RAIL)

/** The projects whose chats show under them, kept per device. */
const OPEN_KEY = "kriyabot-projects-open"

/** How many chats an open project lists before "Show all" sends the rest to its page. */
const SHOWN_CHATS = 5

/** A project with an update's pin or archive applied, for the optimistic row. */
function withChanges(project: Project, input: UpdateProjectInput): Project {
  return {
    ...project,
    pinned: input.pinned ?? project.pinned,
    archived: input.archived ?? project.archived,
  }
}

/**
 * The sidebar's Projects: the user's live projects, pinned first. A row folds open to show its
 * newest chats across every bot; hovering it offers a new chat there. Hidden until there is one;
 * Settings → Projects adds them.
 */
export function ProjectNav({ userId }: { userId: string }) {
  const { actions } = useHubActions()
  const projects = useQuery(hubQueries.projects(userId))

  const [openIds, setOpenIds] = useStoredState(OPEN_KEY, z.array(z.int()), [])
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

  function toggle(projectId: number) {
    setOpenIds(
      openIds.includes(projectId)
        ? openIds.filter((id) => id !== projectId)
        : [...openIds, projectId],
    )
  }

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
            userId={userId}
            project={project}
            open={openIds.includes(project.id)}
            onToggle={() => toggle(project.id)}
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
 * One project: a row that folds its chats open (in the collapsed rail it opens the project's page
 * instead), a hover action for a new chat, and a menu to open, pin or archive it.
 */
function ProjectRow({
  userId,
  project,
  open,
  onToggle,
  onNewChat,
  onUpdate,
}: {
  userId: string
  project: Project
  open: boolean
  onToggle: () => void
  onNewChat: () => void
  onUpdate: (input: UpdateProjectInput) => void
}) {
  const navigate = useNavigate()
  const { state } = useSidebar()
  const page = useMatch({ from: "/_authed/projects/$projectId", shouldThrow: false })

  const current = page?.params.projectId === project.id

  function openPage() {
    void navigate({ to: "/projects/$projectId", params: { projectId: project.id } })
  }

  // The row and its action hover as one group of their own, so hovering a chat below leaves it be.
  return (
    <SidebarMenuItem>
      <div className="group/project relative">
        <ContextMenu>
          <ContextMenuTrigger
            render={
              <SidebarMenuButton
                tooltip={project.name}
                aria-expanded={open}
                className={cn(ROW, current ? ACTIVE_ROW.className : null)}
                onClick={state === "collapsed" ? openPage : onToggle}
              />
            }
          >
            <span className="relative grid size-4.5 shrink-0 place-items-center">
              <Folder
                aria-hidden="true"
                className="size-4.5! text-muted-foreground transition-opacity group-hover/project:opacity-0 group-data-[collapsible=icon]:opacity-100!"
              />
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "absolute size-3.5! text-muted-foreground opacity-0 transition group-hover/project:opacity-100 group-data-[collapsible=icon]:hidden",
                  open ? "rotate-90" : null,
                )}
              />
            </span>
            <span className="min-w-0 flex-1 truncate">{project.name}</span>
            {project.pinned ? (
              <Pin aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
            ) : null}
            {project.defaultBranch ? (
              <BranchChip
                branch={project.defaultBranch}
                className="max-w-[45%] shrink-0 text-muted-foreground/70"
              />
            ) : null}
          </ContextMenuTrigger>
          <ContextMenuContent className="w-48">
            <ContextMenuItem onSelect={openPage}>
              <Folder aria-hidden="true" />
              Open project
            </ContextMenuItem>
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
          <SidebarMenuAction
            aria-label="New chat in project"
            onClick={onNewChat}
            className="group-focus-within/project:opacity-100 group-hover/project:opacity-100 aria-expanded:opacity-100 md:opacity-0"
          >
            <MessageSquarePlus aria-hidden="true" />
          </SidebarMenuAction>
        </IconTooltip>
      </div>
      {open ? <ProjectChats userId={userId} project={project} /> : null}
    </SidebarMenuItem>
  )
}

/** An open project's newest chats across every bot, then "Show all" when there are more. */
function ProjectChats({ userId, project }: { userId: string; project: Project }) {
  const bots = useQuery(hubQueries.bots(userId))
  const { chats } = useProjectChats(userId, project.id)
  const chat = useMatch({ from: "/_authed/bots/$botId/", shouldThrow: false })

  const botsById = new Map((bots.data ?? []).map((bot) => [bot.id, bot]))

  if (!chats) return null

  return (
    <SidebarMenuSub className="mr-0 pr-0">
      {chats.length === 0 ? (
        <li className="px-2 py-1 text-xs text-muted-foreground">No chats yet</li>
      ) : null}
      {chats.slice(0, SHOWN_CHATS).map((item) => (
        <ChatRow
          key={`${item.botId}:${item.threadId}`}
          chat={item}
          bot={botsById.get(item.botId)}
          defaultBranch={project.defaultBranch}
          active={chat?.params.botId === item.botId && chat.search.thread === item.threadId}
        />
      ))}
      {chats.length > SHOWN_CHATS ? (
        <SidebarMenuSubItem>
          <SidebarMenuSubButton
            size="sm"
            className="text-muted-foreground"
            render={<Link to="/projects/$projectId" params={{ projectId: project.id }} />}
          >
            Show all {chats.length}
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      ) : null}
    </SidebarMenuSub>
  )
}

/** Which mark a chat shows at the row's end: waiting on the user beats working. */
function chatMark(chat: ProjectChat): "waiting" | "working" | null {
  if (chat.waiting) return "waiting"

  return chat.running ? "working" : null
}

/** A chat's branch for its row: only one that differs from the project's own. */
function otherBranch(chat: ProjectChat, defaultBranch: string | null): string | null {
  if (chat.branch === defaultBranch) return null

  return chat.branch
}

/**
 * One chat under its project: the bot's face (moving while a reply runs, listening while it
 * waits), the title, its branch when not the project's own, and a working or needs-you mark.
 */
function ChatRow({
  chat,
  bot,
  defaultBranch,
  active,
}: {
  chat: ProjectChat
  bot: Bot | undefined
  defaultBranch: string | null
  active: boolean
}) {
  const title = chat.title ?? "New chat"
  const activity = faceState({
    busy: chat.running,
    waiting: chat.waiting,
    runningTool: null,
    streaming: false,
    failed: false,
    justFinished: false,
    paused: false,
  })
  const branch = otherBranch(chat, defaultBranch)
  const mark = chatMark(chat)

  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton
        isActive={active}
        title={bot ? `${title} · ${bot.name}` : title}
        className={cn("h-8", active ? ACTIVE_ROW.className : null)}
        render={
          <Link
            to="/bots/$botId"
            params={{ botId: chat.botId }}
            search={{ thread: chat.threadId }}
          />
        }
      >
        {bot ? <BotAvatar avatar={bot.avatar} size={16} activity={activity} /> : null}
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {branch ? <BranchChip branch={branch} className="max-w-[40%] shrink-0" /> : null}
        {mark === "waiting" ? (
          <span className="size-1.5 shrink-0 rounded-full bg-warning">
            <span className="sr-only">Needs you</span>
          </span>
        ) : null}
        {mark === "working" ? (
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-info">
            <span className="sr-only">Working</span>
          </span>
        ) : null}
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}
