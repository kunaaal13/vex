import type { Bot } from "@kriyabot/protocol/hub-socket"
import type { Routine, SaveRoutineInput } from "@kriyabot/protocol/routines"
import { describeSchedule } from "@kriyabot/routines/schedule"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { MessageCircleQuestion, Play, Plus } from "lucide-react"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useBotCommands } from "@/shared/hooks/use-bot-commands"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import { Empty, EmptyDescription } from "@/shared/ui/empty"
import { ExpandableText } from "@/shared/ui/expandable-text"

import {
  CHECK_IN_PRESET,
  dialogKey,
  type Editing,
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

/** A bot's routines: prompts it runs on a schedule, each into its own chat. */
export function RoutinesCard({ userId, bot }: { userId: string; bot: Bot }) {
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

  const [editing, setEditing] = useState<Editing>(null)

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
        <Empty>
          <EmptyDescription>
            No routines yet. A routine runs a prompt on a schedule, like a 9am summary of your
            issues, and posts the answer in its own chat.
          </EmptyDescription>
        </Empty>
      ) : (
        <ul className="divide-y rounded-xl border">
          {routines?.map((routine) => (
            <RoutineRow
              key={routine.id}
              botId={bot.id}
              routine={routine}
              busy={command.isPending}
              onCommand={(action) => command.mutate({ action, id: routine.id })}
              onEdit={() => setEditing({ kind: "edit", routine })}
              onDelete={() => void onDelete(routine)}
            />
          ))}
        </ul>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <span className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setEditing({ kind: "new", preset: {} })}>
          <Plus aria-hidden="true" /> New routine
        </Button>
        <Button
          variant="ghost"
          onClick={() => setEditing({ kind: "new", preset: CHECK_IN_PRESET })}
        >
          <MessageCircleQuestion aria-hidden="true" /> New check-in
        </Button>
      </span>
      <RoutineDialog
        key={dialogKey(editing)}
        editing={editing}
        onClose={() => setEditing(null)}
        onSave={onSave}
      />
    </div>
  )
}

/** One routine: its schedule, prompt, recent runs and controls. */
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
    <li className="grid gap-2 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-0.5">
          <span className="truncate text-sm font-medium">{routine.name}</span>
          <span className="text-xs text-muted-foreground">
            {describeSchedule(routine.schedule)} · {routine.timezone}
            {routine.watch ? ` · runs when ${watchLabel(routine.watch)} changes` : ""}
            {routine.quietHours
              ? ` · quiet ${routine.quietHours.start}–${routine.quietHours.end}`
              : ""}
            {routine.checkIn ? " · check-in" : ""}
          </span>
        </div>
        <Badge variant={routine.paused ? "outline" : "secondary"}>
          {routine.paused ? "Paused" : `Next ${whenNext(routine.nextAt)}`}
        </Badge>
      </div>
      <ExpandableText className="text-xs text-muted-foreground">{routine.prompt}</ExpandableText>
      {routine.stopWhen ? (
        <p className="text-xs text-muted-foreground">Stops when: {routine.stopWhen}</p>
      ) : null}
      {routine.pausedReason ? <p className="text-xs text-warning">{routine.pausedReason}</p> : null}
      <RecentRuns runs={routine.runs} />
      <div className="flex flex-wrap items-center gap-1">
        <Button disabled={busy} size="sm" variant="outline" onClick={() => onCommand("run")}>
          <Play aria-hidden="true" /> Run now
        </Button>
        <Button
          size="sm"
          variant="ghost"
          render={
            <Link to="/bots/$botId" params={{ botId }} search={{ thread: routine.threadId }} />
          }
        >
          Open chat
        </Button>
        <Button size="sm" variant="ghost" onClick={onEdit}>
          Edit
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => onCommand(routine.paused ? "resume" : "pause")}
        >
          {routine.paused ? "Resume" : "Pause"}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-muted-foreground hover:text-destructive"
          disabled={busy}
          onClick={onDelete}
        >
          Delete
        </Button>
      </div>
    </li>
  )
}
