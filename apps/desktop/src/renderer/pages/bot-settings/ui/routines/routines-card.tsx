import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { describeSchedule } from "@vex/core/routines/schedule"
import type { Routine, SaveRoutineInput } from "@vex/core/routines/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { cn } from "cn"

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
import { SettingsEmptyState } from "@/shared/ui/settings-panel"

import {
  CHECK_IN_PRESET,
  dialogKey,
  type Editing,
  type Preset,
  watchLabel,
  whenNext,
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
  const error = list.error ? errorMessage(list.error, "Could not load routines. Try again.") : null

  function reload() {
    return queryClient.invalidateQueries({ queryKey: query.queryKey })
  }

  async function onDelete(routine: Routine) {
    const remove = await alert.confirm({
      title: `Delete the ${routine.name} routine?`,
      description: "Its chat stays.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    command.mutate({ action: "delete", id: routine.id })
  }

  async function onSave(input: SaveRoutineInput) {
    await agent.call("saveRoutine", [input])
    void reload()
  }

  return (
    <div className="grid gap-3">
      {routines?.length === 0 ? (
        <SettingsEmptyState>
          <p className="max-w-sm">
            No routines yet. Try a 9am summary of your issues, or a check-in that only speaks up
            when something needs you.
          </p>
          <span className="flex flex-wrap justify-center gap-2">
            <NewRoutineActions onNew={(preset) => onEditingChange({ kind: "new", preset })} />
          </span>
        </SettingsEmptyState>
      ) : (
        <ul className="grid gap-3">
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
        </ul>
      )}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <RoutineDialog
        key={dialogKey(editing)}
        editing={editing}
        onClose={() => onEditingChange(null)}
        onSave={onSave}
      />
    </div>
  )
}

/** The schedule line under a routine's name: when it runs and what shapes it. */
function scheduleLine(routine: Routine): string {
  const parts = [describeSchedule(routine.schedule), routine.timezone]

  if (routine.watch) parts.push(`runs when ${watchLabel(routine.watch)} changes`)

  if (routine.quietHours) parts.push(`quiet ${routine.quietHours.start}–${routine.quietHours.end}`)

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
    <li
      className={cn(
        "grid gap-3 rounded-xl border border-border bg-card p-4",
        routine.paused ? "opacity-80" : null,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              className="min-w-0 cursor-pointer text-start text-sm font-medium break-words outline-none hover:text-foreground focus-visible:focus-ring"
              onClick={onEdit}
            >
              {routine.name}
            </button>
            <Badge variant="secondary" className="shrink-0 tabular-nums">
              {routine.paused ? "Paused" : `Next ${whenNext(routine.nextAt)}`}
            </Badge>
          </span>
          <span className="text-xs text-muted-foreground">{scheduleLine(routine)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            disabled={busy}
            size="sm"
            variant="ghost"
            className="underline decoration-foreground/25 underline-offset-4"
            onClick={() => onCommand("run")}
          >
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
                Edit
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
        </div>
      </div>
      <p className="text-sm leading-relaxed whitespace-pre-line text-muted-foreground">
        {routine.prompt}
      </p>
      {routine.stopWhen ? (
        <p className="text-xs text-muted-foreground">Stops when: {routine.stopWhen}</p>
      ) : null}
      {routine.pausedReason ? (
        <p className="text-xs text-muted-foreground">{routine.pausedReason}</p>
      ) : null}
      {routine.runs.length > 0 ? (
        <div className="border-t border-border pt-2.5">
          <RecentRuns runs={routine.runs} />
        </div>
      ) : null}
    </li>
  )
}
