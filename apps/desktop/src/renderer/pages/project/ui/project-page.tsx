import { useQuery } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { ProjectChat } from "@vex/core/projects/schema"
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
import { Delayed } from "@/shared/ui/delayed"
import { MessageSquarePlus } from "@/shared/ui/icons"
import { PageHeader } from "@/shared/ui/page-header"
import { SegmentedControl, SegmentedControlItem } from "@/shared/ui/segmented-control"
import { SettingsEmptyState, SettingsList } from "@/shared/ui/settings-panel"

import { ProjectGithubSettings } from "./project-github-settings"
import { ProjectSettings } from "./project-settings"
import { ProjectTeam } from "./project-team"

const projectRoute = getRouteApi("/_authed/projects/$projectId")

/** "Writing" or "Needs you" beside a chat that is not idle. */
function ChatStatus({ chat }: { chat: ProjectChat }) {
  if (chat.waiting) return <Badge variant="warning">Needs you</Badge>

  if (!chat.running) return null

  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-info" />
      Working
    </span>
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
    <li className="group flex items-center gap-2 pr-3 transition-colors hover:bg-secondary/60">
      <Link
        to="/bots/$botId"
        params={{ botId: chat.botId }}
        search={{ thread: chat.threadId }}
        className="flex min-w-0 flex-1 items-center gap-3 p-3 outline-none focus-visible:focus-ring-inset"
      >
        {bot ? <BotAvatar avatar={bot.avatar} size={28} className="shrink-0" /> : null}
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm font-medium">{title}</span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="truncate">{bot?.name ?? "Deleted bot"}</span>
            {chat.branch ? (
              <span className="min-w-0 truncate font-mono text-2xs">{chat.branch}</span>
            ) : null}
            <span className="shrink-0 tabular-nums">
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
      <main className="grid flex-1 place-items-center p-8 text-sm text-muted-foreground">
        {projects.isPending ? (
          <Delayed>Loading…</Delayed>
        ) : (
          <Link to="/settings/projects" className="hover:text-foreground">
            This project no longer exists. See your projects
          </Link>
        )}
      </main>
    )
  }

  return (
    <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16">
        <PageHeader
          title={
            <span className="flex items-center gap-3">
              <span className="truncate">{project.name}</span>
              {project.archived ? <Badge variant="secondary">Archived</Badge> : null}
            </span>
          }
          description={
            <span className="flex min-w-0 items-center gap-1.5 text-xs">
              <span className="shrink-0">{runner?.name ?? "Removed runner"}</span>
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
              <ProjectMenu project={project} onDeleted={() => void navigate({ to: "/" })} />
            </>
          }
        />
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
            {chatsQuery.isPending ? (
              <Delayed>
                <p className="text-sm text-muted-foreground">Loading…</p>
              </Delayed>
            ) : null}
            {chats?.length === 0 ? (
              <SettingsEmptyState>
                No chats in this project yet. Add a bot to the team, then start one with New chat.
              </SettingsEmptyState>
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
              <p className="text-md text-destructive" role="alert">
                {errorMessage(chatsQuery.error, "Could not load this project's chats. Try again.")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  )
}
