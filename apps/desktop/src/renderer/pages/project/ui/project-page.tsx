import { type UseQueryResult, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { Project, ProjectChat } from "@vex/core/projects/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useProjectChats } from "@/entities/project"
import { ChatMenu, useChatActions } from "@/features/chat-actions"
import { ProjectMenu } from "@/features/manage-project"
import { NewProjectChatDialog } from "@/features/start-project-chat"
import { hubQueries } from "@/shared/api/hub-queries"
import { Badge } from "@/shared/ui/badge"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { MessageSquarePlus } from "@/shared/ui/icons"
import { PageBody } from "@/shared/ui/page-body"
import { PageHeader } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SettingsList } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { StatusChip } from "@/shared/ui/status-chip"

import { ProjectGithubSettings } from "./project-github-settings"
import { ProjectSettings } from "./project-settings"
import { ProjectTeam } from "./project-team"

const projectRoute = getRouteApi("/_authed/projects/$projectId")

/** "Writing" or "Needs you" beside a chat that is not idle. */
function ChatStatus({ chat }: { chat: ProjectChat }) {
  if (chat.waiting) return <Badge variant="warning">Needs you</Badge>

  if (!chat.running) return null

  return (
    <StatusChip tone="running" pulse className="shrink-0">
      Working
    </StatusChip>
  )
}

/** One chat in the project: its bot, title, branch and status; opens the chat. A ⋯ menu renames or deletes it. */
function ChatRow({
  chat,
  bot,
  onChanged,
}: {
  chat: ProjectChat
  bot: Bot | undefined
  onChanged: () => void
}) {
  const actions = useChatActions(chat.botId)

  const title = chat.title ?? "New chat"
  const ref = {
    threadId: chat.threadId,
    title,
    worktree: chat.environment === "worktree",
    branch: chat.branch,
  }

  return (
    <li className="group flex items-center gap-2 pr-3 transition-colors hover:bg-hover">
      <Link
        to="/bots/$botId"
        params={{ botId: chat.botId }}
        search={{ thread: chat.threadId }}
        className="flex min-w-0 flex-1 items-center gap-3 p-3 outline-none focus-visible:focus-ring-inset"
      >
        {bot ? <BotAvatar avatar={bot.avatar} size={28} className="shrink-0" /> : null}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-md font-medium" title={title}>
            {title}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="truncate">{bot?.name ?? "Deleted bot"}</span>
            {chat.branch ? (
              <span className="min-w-0 truncate font-mono text-2xs">{chat.branch}</span>
            ) : null}
            <span className="shrink-0 tabular-nums" title={new Date(chat.lastAt).toLocaleString()}>
              {new Date(chat.lastAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
              })}
            </span>
          </span>
        </span>
        <ChatStatus chat={chat} />
      </Link>
      <ChatMenu
        title={title}
        onRename={() => void actions.rename(ref).then(onChanged)}
        onDelete={() => void actions.remove(ref).then(onChanged)}
      />
    </li>
  )
}

/** A project: where it is and its team, then its chats across every bot or its settings, one at a time. */
export function ProjectPage({ userId, projectId }: { userId: string; projectId: number }) {
  const navigate = useNavigate()
  const { tab = "chats", github } = projectRoute.useSearch()
  const projects = useQuery(hubQueries.projects(userId))
  const runners = useQuery(hubQueries.runners(userId))
  const bots = useQuery(hubQueries.bots(userId))
  const { query: chatsQuery, chats } = useProjectChats(userId, projectId)

  const [starting, setStarting] = useState(false)
  // The team member a "New chat here" picked; undefined lets the dialog pick the first.
  const [startWith, setStartWith] = useState<number | undefined>(undefined)

  const project = projects.data?.find((item) => item.id === projectId)
  const runner = runners.data?.find((item) => item.id === project?.runnerId)
  const botsById = new Map((bots.data ?? []).map((bot) => [bot.id, bot]))

  function startChat(botId: number | undefined) {
    setStartWith(botId)
    setStarting(true)
  }

  if (!project) {
    return (
      <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        <PageBody>
          <MissingProject projects={projects} />
        </PageBody>
      </main>
    )
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageBody>
        <PageHeader
          title={
            <span className="flex items-center gap-3">
              <span className="truncate">{project.name}</span>
              {project.archived ? <Badge variant="secondary">Archived</Badge> : null}
            </span>
          }
          description={
            <span className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="shrink-0">{runner?.name ?? "Removed computer"}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate font-mono" title={project.path}>
                {project.path}
              </span>
              {project.defaultBranch ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0 font-mono">{project.defaultBranch}</span>
                </>
              ) : null}
            </span>
          }
          action={
            <>
              <Button disabled={project.archived} onClick={() => startChat(undefined)}>
                <MessageSquarePlus aria-hidden="true" /> New chat
              </Button>
              <NewProjectChatDialog
                key={startWith ?? "team"}
                project={project}
                botId={startWith}
                open={starting}
                onOpenChange={setStarting}
              />
              <ProjectMenu
                project={project}
                onDeleted={() => void navigate({ to: "/" })}
                onNewChat={() => startChat(undefined)}
              />
            </>
          }
        />
        {project.archived ? (
          <p className="-mt-4 mb-6 text-md text-muted-foreground">
            This project is archived. Unarchive it from its ⋯ menu to start a chat.
          </p>
        ) : null}
        <ProjectTeam project={project} onNewChat={(bot) => startChat(bot.id)} />
        <SegmentedControl
          value={tab}
          onValueChange={(value) =>
            void navigate({
              to: "/projects/$projectId",
              params: { projectId },
              search: value === "settings" ? { tab: "settings" } : {},
              replace: true,
              resetScroll: false,
            })
          }
          aria-label="Project view"
          className="mb-6"
        >
          <SegmentedControlItem value="chats">
            Chats
            {chats && chats.length > 0 ? (
              <span className="text-muted-foreground tabular-nums">{chats.length}</span>
            ) : null}
          </SegmentedControlItem>
          <SegmentedControlItem value="settings">Settings</SegmentedControlItem>
        </SegmentedControl>
        {tab === "settings" ? (
          <div className="grid gap-6">
            <ProjectSettings project={project} />
            <ProjectGithubSettings userId={userId} project={project} connectionResult={github} />
          </div>
        ) : null}
        {tab === "chats" ? (
          <div className="grid gap-3">
            {chatsQuery.isPending ? <LoadingState>Loading chats…</LoadingState> : null}
            {chats?.length === 0 ? (
              <EmptyState
                title="No chats yet"
                description="Add a bot to the team, then start one with New chat."
              />
            ) : null}
            {chats && chats.length > 0 ? (
              <SettingsList>
                {chats.map((chat) => (
                  <ChatRow
                    key={`${chat.botId}:${chat.threadId}`}
                    chat={chat}
                    bot={botsById.get(chat.botId)}
                    onChanged={() => void chatsQuery.refetch()}
                  />
                ))}
              </SettingsList>
            ) : null}
            {chatsQuery.error ? (
              <ErrorState
                message={errorMessage(chatsQuery.error, "Could not load this project's chats.")}
                retrying={chatsQuery.isFetching}
                onRetry={() => void chatsQuery.refetch()}
              />
            ) : null}
          </div>
        ) : null}
      </PageBody>
    </main>
  )
}

/**
 * The page when the project is not in the list: still loading, a list that failed to load (never
 * shown as a deletion), or a project that really was removed.
 */
function MissingProject({ projects }: { projects: UseQueryResult<readonly Project[]> }) {
  if (projects.isPending) return <LoadingState>Loading this project…</LoadingState>

  if (projects.isError) {
    return (
      <ErrorState
        message={errorMessage(projects.error, "Could not load your projects.")}
        retrying={projects.isFetching}
        onRetry={() => void projects.refetch()}
      />
    )
  }

  return (
    <EmptyState
      title="This project was removed."
      action={
        <Button variant="outline" size="sm" render={<Link to="/settings/projects" />}>
          See projects
        </Button>
      }
    />
  )
}
