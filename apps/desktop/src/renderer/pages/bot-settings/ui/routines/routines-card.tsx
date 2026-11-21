import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import type { Routine, SaveRoutineInput } from "@vex/core/routines/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import type { ReactNode } from "react"

import { clockTime, scheduleText, whenNext } from "@/entities/routine"
import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import {
  MessageCircleQuestion,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
} from "@/shared/ui/icons"
import { SettingsList, SettingsRow } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import {
  CHECK_IN_PRESET,
  dialogKey,
  type Editing,
  type Preset,
  watchLabel,
} from "../../model/routine-draft"
import { RecentRuns } from "./recent-runs"
import { RoutineDialog } from "./routine-dialog"

/** One button's command on one routine. */
interface RoutineCommand {
  action: "delete" | "pause" | "resume" | "run"
  id: number
}

const COMMAND_DONE: Record<RoutineCommand["action"], string> = {
  delete: "Routine deleted",
  pause: "Routine paused",
  resume: "Routine resumed",
  run: "Routine started",
}

/** The create actions: a new routine, or a new check-in from its preset. */
export function NewRoutineActions({ onNew }: { onNew: (preset: Preset) => void }) {
  return (
    <>
      <Button variant="outline" onClick={() => onNew(CHECK_IN_PRESET)}>
        <MessageCircleQuestion aria-hidden="true" /> New check-in
      </Button>
      <Button onClick={() => onNew({})}>
        <Plus aria-hidden="true" /> New routine
      </Button>
    </>
  )
}

/**
 * A bot's routines: prompts it runs on a schedule, each into its own chat. The section owns the
 * editor state so its header actions can open the same dialog.
 */
export function RoutinesCard({
  userId,
  bot,
  editing,
  onEditingChange,
}: {
  userId: string
  bot: Bot
  editing: Editing
  onEditingChange: (editing: Editing) => void
}) {
  const alert = useAlert()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const agent = useBotCommands(bot.id)
  const query = botQueries.routines(userId, bot.id)
  const list = useQuery(query)

  const command = useActionMutation({
    mutationFn: async ({ action, id }: RoutineCommand): Promise<number | null> => {
      if (action === "run") {
        const { threadId } = await agent.call<{ threadId: number }>("runRoutineNow", [{ id }])

        return threadId
      }

      if (action === "delete") await agent.call("deleteRoutine", [{ id }])
      else await agent.call("setRoutinePaused", [{ id, paused: action === "pause" }])

      return null
    },
    onSuccess: (threadId) => {
      void reload()

      // Run now opens the routine's chat to follow it; the other commands stay here.
      if (threadId !== null) {
        void navigate({
          to: "/bots/$botId",
          params: { botId: bot.id },
          search: { thread: threadId },
        })
      }
    },
    loadingMessage: "Updating routine…",
    successMessage: (_threadId, { action }) => COMMAND_DONE[action],
    errorMessage: "Could not update routine",
  })

  const routines = list.data ?? null

  function reload() {
    return queryClient.invalidateQueries({ queryKey: query.queryKey })
  }

  async function onDelete(routine: Routine) {
    const remove = await alert.confirm({
      title: `Delete the ${routine.name} routine?`,
      description: "Its chat and past runs stay.",
      destructive: true,
      confirmLabel: "Delete routine",
    })

    if (!remove) return

    command.mutate({ action: "delete", id: routine.id })
  }

  async function onSave(input: SaveRoutineInput) {
    await agent.call("saveRoutine", [input])
    void reload()
  }

  return (
    <>
      <RoutineList
        routines={routines}
        failed={list.isError}
        retrying={list.isFetching}
        onRetry={() => void list.refetch()}
        onNew={(preset) => onEditingChange({ kind: "new", preset })}
      >
        {routines?.map((routine) => (
          <RoutineRow
            key={routine.id}
            botId={bot.id}
            routine={routine}
            busy={command.isPending}
            onCommand={(action) => command.mutate({ action, id: routine.id })}
            onEdit={() => onEditingChange({ kind: "edit", routine })}
            onDelete={() => void onDelete(routine)}
          />
        ))}
      </RoutineList>
      <RoutineDialog
        key={dialogKey(editing)}
        editing={editing}
        onClose={() => onEditingChange(null)}
        onSave={onSave}
      />
    </>
  )
}

/** The list's state: loading, failed (with a retry), empty (with the create actions), or rows. */
function RoutineList({
  routines,
  failed,
  retrying,
  onRetry,
  onNew,
  children,
}: {
  routines: Routine[] | null
  failed: boolean
  retrying: boolean
  onRetry: () => void
  onNew: (preset: Preset) => void
  children: ReactNode
}) {
  if (!routines && failed) {
    return <ErrorState message="Couldn't load routines." onRetry={onRetry} retrying={retrying} />
  }

  if (!routines) return <LoadingState>Loading routines…</LoadingState>

  if (routines.length === 0) {
    return (
      <EmptyState
        title="No routines yet"
        description="Try a 9am summary of your issues, or a check-in that only speaks up when something needs you."
        action={
          <span className="flex flex-wrap gap-2">
            <NewRoutineActions onNew={onNew} />
          </span>
        }
      />
    )
  }

  return <SettingsList>{children}</SettingsList>
}

/** The schedule line under a routine's name: when it runs and what shapes it. */
function scheduleLine(routine: Routine): string {
  const parts = [scheduleText(routine.schedule), routine.timezone]

  if (routine.watch) parts.push(`runs when ${watchLabel(routine.watch)} changes`)

  if (routine.quietHours)
    parts.push(`quiet ${clockTime(routine.quietHours.start)}–${clockTime(routine.quietHours.end)}`)

  if (routine.checkIn) parts.push("check-in")

  return parts.join(" · ")
}

/** One routine: name, schedule and status on top, the prompt, then its last run. */
function RoutineRow({
  botId,
  routine,
  busy,
  onCommand,
  onEdit,
  onDelete,
}: {
  botId: number
  routine: Routine
  busy: boolean
  onCommand: (action: "pause" | "resume" | "run") => void
  onEdit: () => void
  onDelete: () => void
}) {
  return (
    <li>
      <SettingsRow
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              className="min-w-0 cursor-pointer truncate rounded-xs text-left underline-offset-4 outline-none hover:underline focus-visible:focus-ring"
              title={routine.name}
              onClick={onEdit}
            >
              {routine.name}
            </button>
            <Badge variant={routine.paused ? "warning" : "secondary"} className="shrink-0">
              {routine.paused ? "Paused" : `Next ${whenNext(routine.nextAt)}`}
            </Badge>
          </span>
        }
        description={<span className="whitespace-pre-line">{routine.prompt}</span>}
        status={scheduleLine(routine)}
        control={
          <>
            <Button disabled={busy} size="sm" variant="outline" onClick={() => onCommand("run")}>
              <Play aria-hidden="true" /> Run now
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground"
                    aria-label={`More for ${routine.name}`}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  render={
                    <Link
                      to="/bots/$botId"
                      params={{ botId }}
                      search={{ thread: routine.threadId }}
                    />
                  }
                >
                  <MessageSquare aria-hidden="true" />
                  Open chat
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil aria-hidden="true" />
                  Edit…
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={busy}
                  onSelect={() => onCommand(routine.paused ? "resume" : "pause")}
                >
                  {routine.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                  {routine.paused ? "Resume" : "Pause"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" disabled={busy} onSelect={onDelete}>
                  <Trash2 aria-hidden="true" />
                  Delete…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <RoutineDetails routine={routine} />
      </SettingsRow>
    </li>
  )
}

/** What shapes a routine beyond its schedule: its stop rule, why it paused, and its last runs. */
function RoutineDetails({ routine }: { routine: Routine }) {
  const shown =
    Boolean(routine.stopWhen) || Boolean(routine.pausedReason) || routine.runs.length > 0

  if (!shown) return null

  return (
    <div className="mt-3 grid gap-2">
      {routine.stopWhen ? (
        <p className="text-xs text-muted-foreground">Stops when: {routine.stopWhen}</p>
      ) : null}
      {routine.pausedReason ? (
        <p className="text-xs text-warning-text">{routine.pausedReason}</p>
      ) : null}
      {routine.runs.length > 0 ? (
        <div className="border-t border-border pt-2.5">
          <RecentRuns runs={routine.runs} />
        </div>
      ) : null}
    </div>
  )
}
